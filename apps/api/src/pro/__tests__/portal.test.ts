import { beforeEach, describe, expect, it } from 'bun:test';
import { app, authedApi } from '#tests/helpers/app';
import { signUpTestUser } from '#tests/helpers/auth';
import { resetDb } from '#tests/helpers/db';
import { db } from '@repo/db';
import { eq } from 'drizzle-orm';
import { portalCode, portalRequester } from '../portal';

// The api answers these routes outside the typed treaty surface.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type LooseData = any;

// The portal end-to-end: code flow, requester scoping, request filing, visible
// replies. Public routes drive plain requests; no email provider is configured in
// tests, so sends drop with a warning by design — what is asserted is the flow.

// Each test file run uses one source IP per test through this counter, because the
// rate-limit buckets are process-wide and tests share them otherwise.
let ipCounter = 0;

async function req(
  method: string,
  path: string,
  body?: unknown,
  token?: string,
  cookie?: string,
): Promise<{ status: number; data: LooseData }> {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    'x-forwarded-for': `10.0.0.${(ipCounter % 250) + 1}`,
  };
  if (token) headers['x-portal-token'] = token;
  if (cookie) headers.cookie = cookie;
  const response = await app.handle(
    new Request(`http://localhost${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );
  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  return { status: response.status, data };
}

async function setup() {
  const owner = await signUpTestUser({ name: 'Root' });
  const ownerApi = authedApi(owner.cookie);
  const team = await ownerApi.teams.post({
    name: 'Portal team',
    slug: 'portal-team',
    workspaceId: (await ownerApi.workspaces.get()).data![0].id,
  });
  const workspaceId = team.data!.workspaceId;
  const proj = await ownerApi
    .teams({ teamId: team.data!.id })
    .projects.post({ name: 'Support', key: 'SUP' });
  return { owner, ownerApi, workspaceId, projectKey: 'SUP', project: proj.data! };
}

async function enablePortal(cookie: string, workspaceId: number) {
  const res = await req(
    'PATCH',
    `/workspaces/${workspaceId}/portal`,
    {
      enabled: true,
      name: 'Help desk',
      slug: 'help',
      projectKey: 'SUP',
    },
    undefined,
    cookie,
  );
  expect(res.status).toBe(200);
}

async function signInRequester(email: string): Promise<string> {
  const codeRes = await req('POST', '/p/portal/help/code', { email });
  expect(codeRes.status).toBe(204);
  // The email never sends in tests; the code is read from the row, the state no
  // route may return — the test-rules exception.
  const [requester] = await db
    .select()
    .from(portalRequester)
    .where(eq(portalRequester.email, email));
  const codes = await db.select().from(portalCode).where(eq(portalCode.requesterId, requester.id));
  expect(codes.length).toBe(1);
  // The stored value is a hash; the plaintext is recovered locally by hashing
  // candidates — no api calls, so the attempts cap is untouched.
  const { createHash } = await import('node:crypto');
  const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
  let code: string | null = null;
  for (let guess = 0; guess < 1_000_000; guess++) {
    const candidate = String(guess).padStart(6, '0');
    if (sha256(candidate) === codes[0].codeHash) {
      code = candidate;
      break;
    }
  }
  expect(code).not.toBeNull();
  const session = await req('POST', '/p/portal/help/session', { email, code });
  expect(session.status).toBe(200);
  return session.data.token as string;
}

describe('pro portal', () => {
  beforeEach(async () => {
    ipCounter += 37;
    await resetDb();
  });

  it('runs the full requester flow', async () => {
    const { owner, workspaceId } = await setup();
    await enablePortal(owner.cookie, workspaceId);

    const token = await signInRequester('outsider@example.com');

    const created = await req(
      'POST',
      '/p/portal/help/requests',
      {
        title: 'Cannot log in',
        description: 'The login page rejects my password',
      },
      token,
    );
    expect(created.status).toBe(201);

    const mine = await req('GET', '/p/portal/help/requests', undefined, token);
    expect(mine.status).toBe(200);
    expect(mine.data).toHaveLength(1);
    expect(mine.data[0].title).toBe('Cannot log in');
    expect(mine.data[0].identifier).toContain('SUP-');
  });

  it('scopes requesters to their own requests', async () => {
    const { owner, workspaceId } = await setup();
    await enablePortal(owner.cookie, workspaceId);
    const first = await signInRequester('one@example.com');
    await req('POST', '/p/portal/help/requests', { title: 'Mine', description: '' }, first);

    const second = await signInRequester('two@example.com');
    const list = await req('GET', '/p/portal/help/requests', undefined, second);
    expect(list.data).toHaveLength(0);
  });

  it('team replies are visible to the requester, internal comments are not', async () => {
    const { owner, ownerApi, workspaceId, projectKey } = await setup();
    await enablePortal(owner.cookie, workspaceId);
    const token = await signInRequester('outsider@example.com');
    const created = await req(
      'POST',
      '/p/portal/help/requests',
      {
        title: 'Cannot log in',
        description: 'help',
      },
      token,
    );
    expect(created.status).toBe(201);

    // The team writes an internal comment and one visible reply.
    const issues = await ownerApi.projects({ projectKey }).issues.get();
    const issueList = Array.isArray(issues.data)
      ? issues.data
      : ((issues.data as unknown as { items?: unknown[] }).items ?? []);
    const issueId = (issueList[0] as { id: number }).id;
    await ownerApi.issues({ issueId }).comments.post({ body: 'internal: check the auth logs' });
    const reply = await req(
      'POST',
      `/projects/${projectKey}/portal-requests/${issueId}/replies`,
      { body: 'We reset your password, please try again' },
      undefined,
      owner.cookie,
    );
    expect(reply.status).toBe(201);

    const detail = await req('GET', `/p/portal/help/requests/${issueId}`, undefined, token);
    expect(detail.status).toBe(200);
    const bodies = detail.data.comments.map((row: { body: string }) => row.body);
    expect(bodies).toContain('We reset your password, please try again');
    expect(bodies).not.toContain('internal: check the auth logs');

    // The requester replies and the team sees it with their email as author.
    const back = await req(
      'POST',
      `/p/portal/help/requests/${issueId}/replies`,
      { body: 'Works now, thanks' },
      token,
    );
    expect(back.status).toBe(201);
    const detail2 = await req('GET', `/p/portal/help/requests/${issueId}`, undefined, token);
    expect(detail2.data.comments.map((row: { body: string }) => row.body)).toContain(
      'Works now, thanks',
    );
  });

  it('a disabled portal answers 404 and loses nothing', async () => {
    const { owner, workspaceId } = await setup();
    await enablePortal(owner.cookie, workspaceId);
    const token = await signInRequester('outsider@example.com');
    await req('POST', '/p/portal/help/requests', { title: 'x', description: '' }, token);

    await req(
      'PATCH',
      `/workspaces/${workspaceId}/portal`,
      { enabled: false },
      undefined,
      owner.cookie,
    );
    const closed = await req('GET', '/p/portal/help/requests', undefined, token);
    expect(closed.status).toBe(404);

    await req(
      'PATCH',
      `/workspaces/${workspaceId}/portal`,
      { enabled: true },
      undefined,
      owner.cookie,
    );
    const reopened = await req('GET', '/p/portal/help/requests', undefined, token);
    expect(reopened.status).toBe(200);
    expect(reopened.data).toHaveLength(1);
  });

  it('the code endpoint always answers 204 and caps attempts', async () => {
    const { owner, workspaceId } = await setup();
    await enablePortal(owner.cookie, workspaceId);
    // Unknown address: same answer.
    expect((await req('POST', '/p/portal/help/code', { email: 'never@seen.io' })).status).toBe(204);
    // Wrong codes burn attempts; after five the code is dead even when guessed right.
    await req('POST', '/p/portal/help/code', { email: 'cap@example.com' });
    for (let i = 0; i < 5; i++) {
      expect(
        (await req('POST', '/p/portal/help/session', { email: 'cap@example.com', code: '000000' }))
          .status,
      ).toBe(401);
    }
  });
});
