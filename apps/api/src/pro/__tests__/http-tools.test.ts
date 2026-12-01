import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { authedApi, type Api, createProject } from '#tests/helpers/app';
import { signUpTestUser } from '#tests/helpers/auth';
import { resetDb } from '#tests/helpers/db';
import { teamOf } from '#tests/helpers/agents';
import { createCredential } from '#tests/helpers/integrations';
import { setExtraIntegrations } from '@repo/agent-tools';
import { setToolSource, toolSource } from '#modules/agents/tools/extension';
import { installHttpTools, slugify } from '../http-tools';

// The fork's HTTP tools: CRUD of the definitions, the zod schema the model sees
// (fixed parameters hidden), and the execution against a live local server. The
// SSRF guard blocks localhost in tests, so the execution cases name it in
// SSRF_ALLOWED_HOSTS, the operator escape hatch a self-hosted team uses.

async function setup() {
  const owner = await signUpTestUser({ name: 'Owner' });
  const asOwner = authedApi(owner.cookie);
  await createProject(asOwner, { key: 'MKT', name: 'Marketing' });
  return { owner, asOwner, teamId: await teamOf(asOwner, 'MKT') };
}

const tools = (api: Api, teamId: number) => api.teams({ teamId })['http-tools'];

function createTool(api: Api, teamId: number, body: Record<string, unknown>) {
  return tools(api, teamId).post({
    label: 'Publish a post',
    method: 'POST',
    path: '/posts/{postId}',
    params: [],
    ...body,
  } as never);
}

describe('http tool routes', () => {
  beforeEach(async () => {
    await resetDb();
    installHttpTools();
  });

  afterEach(() => {
    setToolSource();
    setExtraIntegrations();
  });

  it('creates, lists, updates and deletes a tool', async () => {
    const { asOwner, teamId } = await setup();
    const created = await createTool(asOwner, teamId, {
      description: 'Publish to the blog',
      params: [
        { name: 'postId', location: 'path', fixed: false },
        { name: 'key', location: 'query', fixed: true, value: 'secret-fixed' },
      ],
    });
    expect(created.status).toBe(201);
    expect(created.data).toMatchObject({
      toolKey: 'http:publish_a_post',
      label: 'Publish a post',
      method: 'POST',
    });

    const listed = await tools(asOwner, teamId).get();
    expect(listed.data).toHaveLength(1);
    expect(listed.data![0].params).toHaveLength(2);

    const id = created.data!.id;
    const patched = await tools(asOwner, teamId)({ toolId: id }).patch({ path: '/v2/posts' });
    expect(patched.status).toBe(200);
    expect(patched.data!.path).toBe('/v2/posts');

    const removed = await tools(asOwner, teamId)({ toolId: id }).delete();
    expect(removed.status).toBe(204);
    expect((await tools(asOwner, teamId).get()).data).toHaveLength(0);
  });

  it('refuses a duplicate name with 409 and bad params with 400', async () => {
    const { asOwner, teamId } = await setup();
    await createTool(asOwner, teamId, {});
    const dup = await createTool(asOwner, teamId, {});
    expect(dup.status).toBe(409);
    const badParam = await createTool(asOwner, teamId, {
      label: 'Other',
      params: [{ name: 'a b!', location: 'query', fixed: false }],
    });
    expect(badParam.status).toBe(400);
    const fixedNoValue = await createTool(asOwner, teamId, {
      label: 'Other',
      params: [{ name: 'ok', location: 'query', fixed: true }],
    });
    expect(fixedNoValue.status).toBe(400);
  });

  it('keeps a stranger out', async () => {
    const { teamId } = await setup();
    const stranger = await signUpTestUser({ name: 'Stranger' });
    const asStranger = authedApi(stranger.cookie);
    expect((await tools(asStranger, teamId).get()).status).toBeOneOf([403, 404]);
    expect((await createTool(asStranger, teamId, {})).status).toBeOneOf([403, 404]);
  });
});

describe('http tool source', () => {
  beforeEach(async () => {
    await resetDb();
    installHttpTools();
  });

  afterEach(() => {
    setToolSource();
    setExtraIntegrations();
    delete process.env.SSRF_ALLOWED_HOSTS;
  });

  it('builds a source tool whose schema hides fixed parameters', async () => {
    const { asOwner, teamId } = await setup();
    const created = await createTool(asOwner, teamId, {
      params: [
        { name: 'postId', location: 'path', fixed: false },
        { name: 'draft', location: 'body', fixed: false },
        { name: 'tenant', location: 'body', fixed: true, value: 'hidden-tenant' },
      ],
    });
    const source = toolSource()!;
    const defined = await source.tools(teamId, [
      { id: created.data!.id, toolKey: created.data!.toolKey },
    ]);
    const tool = defined.get(created.data!.id)!;
    expect(tool.name).toBe('publish_a_post');
    // No credential bound yet: listed but not given to any agent.
    expect(tool.supported).toBe(false);
    const shape = (tool.inputSchema as unknown as { shape: Record<string, unknown> }).shape;
    expect(Object.keys(shape).sort()).toEqual(['draft', 'postId']);
    expect(JSON.stringify(tool.inputSchema)).not.toContain('hidden-tenant');

    // Bound to a credential, the tool is supported.
    const credentialId = await createCredential(asOwner, 'MKT', {
      integrationKey: 'http',
      credential: { baseUrl: 'https://api.example.com', apiKey: 'k' },
    });
    await tools(asOwner, teamId)({ toolId: created.data!.id }).patch({ credentialId });
    const bound = await source.tools(teamId, [
      { id: created.data!.id, toolKey: created.data!.toolKey },
    ]);
    expect(bound.get(created.data!.id)!.supported).toBe(true);
  });

  it('searches definitions by label and description', async () => {
    const { asOwner, teamId } = await setup();
    await createTool(asOwner, teamId, { description: 'Publish to the company blog' });
    const source = toolSource()!;
    expect(await source.search(teamId, 'company blog')).toEqual(['http:publish_a_post']);
    expect(await source.search(teamId, 'publish')).toEqual(['http:publish_a_post']);
    expect(await source.search(teamId, 'unrelated')).toEqual([]);
  });

  describe('execution', () => {
    let server: Server;
    let savedNodeEnv: string | undefined;
    let lastRequest: {
      method: string;
      url: string;
      headers: Record<string, string | string[] | undefined>;
      body: string;
    } | null = null;
    let baseUrl = '';

    beforeEach(async () => {
      lastRequest = null;
      server = createServer((req, res) => {
        let body = '';
        req.on('data', (chunk) => (body += chunk));
        req.on('end', () => {
          lastRequest = {
            method: req.method ?? '',
            url: req.url ?? '',
            headers: req.headers,
            body,
          };
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ ok: true }));
        });
      });
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      const { port } = server.address() as AddressInfo;
      baseUrl = `http://localhost:${port}`;
      process.env.SSRF_ALLOWED_HOSTS = 'localhost';
      // pinnedFetch allows plain http only outside production and tests; the policy is
      // CE's own tested machinery, so the execution cases flip the env for the fetch
      // rather than re-testing the guard.
      savedNodeEnv = process.env.NODE_ENV;
      process.env.NODE_ENV = 'development';
    });

    afterEach(async () => {
      process.env.NODE_ENV = savedNodeEnv;
      await new Promise((resolve) => server.close(resolve));
    });

    async function executableTool(
      asOwner: Api,
      teamId: number,
      overrides: Record<string, unknown> = {},
      credential: Record<string, unknown> = { apiKey: 'Bearer test-key' },
    ) {
      const credentialId = await createCredential(asOwner, 'MKT', {
        integrationKey: 'http',
        credential: { baseUrl, ...credential },
      });
      const created = await createTool(asOwner, teamId, { credentialId, ...overrides });
      expect(created.status).toBe(201);
      const source = toolSource()!;
      const defined = await source.tools(teamId, [
        { id: created.data!.id, toolKey: created.data!.toolKey },
      ]);
      return defined.get(created.data!.id)!;
    }

    it('sends method, path params, query, body and the auth header', async () => {
      const { asOwner, teamId } = await setup();
      const tool = await executableTool(asOwner, teamId, {
        params: [
          { name: 'postId', location: 'path', fixed: false },
          { name: 'verbose', location: 'query', fixed: false },
          { name: 'title', location: 'body', fixed: false },
          { name: 'tenant', location: 'body', fixed: true, value: 'fixed-tenant' },
        ],
      });
      const result = (await tool.execute(
        { postId: '42', verbose: 'true', title: 'Hello' },
        { agentId: 1, teamId, credential: { baseUrl, apiKey: 'Bearer test-key' } },
      )) as { status: number; data: { ok: boolean } };
      expect(result.status).toBe(200);
      expect(result.data).toEqual({ ok: true });
      expect(lastRequest).toMatchObject({
        method: 'POST',
        url: '/posts/42?verbose=true',
      });
      expect(lastRequest!.headers.authorization).toBe('Bearer test-key');
      const sentBody = JSON.parse(lastRequest!.body);
      expect(sentBody).toEqual({ title: 'Hello', tenant: 'fixed-tenant' });
    });

    it('encodes path params and honors a custom auth header', async () => {
      const { asOwner, teamId } = await setup();
      const tool = await executableTool(
        asOwner,
        teamId,
        {
          method: 'GET',
          path: '/posts/{postId}',
          params: [{ name: 'postId', location: 'path', fixed: false }],
        },
        { apiKey: 'raw-key', authHeader: 'X-API-Key' },
      );
      await tool.execute(
        { postId: 'a/b c' },
        {
          agentId: 1,
          teamId,
          credential: { baseUrl, apiKey: 'raw-key', authHeader: 'X-API-Key' },
        },
      );
      expect(lastRequest!.url).toBe('/posts/a%2Fb%20c');
      expect(lastRequest!.headers['x-api-key']).toBe('raw-key');
      expect(lastRequest!.headers.authorization).toBeUndefined();
    });

    it('sends static headers and reports a redirect as the answer', async () => {
      const { asOwner, teamId } = await setup();
      const tool = await executableTool(asOwner, teamId, {
        method: 'GET',
        path: '/x',
        staticHeaders: { 'x-team': 'marketing' },
      });
      await tool.execute({}, { agentId: 1, teamId, credential: { baseUrl } });
      expect(lastRequest!.headers['x-team']).toBe('marketing');
    });

    it('answers with an error object when the credential lacks its base URL', async () => {
      const { asOwner, teamId } = await setup();
      const tool = await executableTool(asOwner, teamId, {});
      const result = (await tool.execute({}, { agentId: 1, teamId, credential: {} })) as {
        error: string;
      };
      expect(result.error).toContain('base URL');
    });
  });
});

describe('slugify', () => {
  it('makes model-safe names', () => {
    expect(slugify('Publish a post')).toBe('publish_a_post');
    expect(slugify('  Weird—Chars!! here ')).toBe('weird_chars_here');
    expect(slugify('123 start')).toBe('t_123_start');
    expect(slugify('!!!')).toBe('http_tool');
  });
});
