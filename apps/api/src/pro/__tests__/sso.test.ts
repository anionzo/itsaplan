import { beforeEach, describe, expect, it } from 'bun:test';
import { app, authedApi } from '#tests/helpers/app';
import { signUpTestUser } from '#tests/helpers/auth';
import { resetDb } from '#tests/helpers/db';
import { db, ssoProvider } from '@repo/db';
import { eq } from 'drizzle-orm';

// The api answers these routes outside the typed treaty surface.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type LooseData = any;

// Workspace SSO over @better-auth/sso. The tests drive plain requests because the
// routes sit outside the typed planner surface, as the email-domain tests do.

async function req(
  cookie: string,
  method: string,
  path: string,
  body?: unknown,
): Promise<{ status: number; data: LooseData }> {
  const response = await app.handle(
    new Request(`http://localhost${path}`, {
      method,
      headers: { cookie, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );
  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text };
  }
  return { status: response.status, data };
}

// No idpMetadata XML on purpose: with it the entry point is ignored, and a fixture
// document without a SingleSignOnService fails inside request construction.
const SAML = {
  issuer: 'https://idp.example.test/saml',
  entryPoint: 'https://idp.example.test/saml/sso',
  cert: '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----',
  idpMetadata: { entityID: 'https://idp.example.test/saml' },
};

async function setup() {
  const owner = await signUpTestUser({ name: 'Root' });
  const ownerApi = authedApi(owner.cookie);
  const team = await ownerApi.teams.post({
    name: 'Scoped team',
    slug: 'scoped',
    workspaceId: (await ownerApi.workspaces.get()).data![0].id,
  });
  const workspaceId = team.data!.workspaceId;
  return { owner, ownerApi, workspaceId };
}

async function addVerifiedDomain(cookie: string, workspaceId: number, domain: string) {
  const added = await req(cookie, 'POST', `/workspaces/${workspaceId}/email-domains`, { domain });
  expect(added.status).toBe(201);
  // DNS verification cannot run in a test; the verified state is written directly,
  // the one write no route offers — the same exception the test rules allow.
  const { workspaceEmailDomain } = await import('../email-domains');
  const { eq: eq2, and: and2 } = await import('drizzle-orm');
  await db
    .update(workspaceEmailDomain)
    .set({ verifiedAt: new Date() })
    .where(
      and2(
        eq2(workspaceEmailDomain.id, added.data.id),
        eq2(workspaceEmailDomain.workspaceId, workspaceId),
      ),
    );
  return added.data.id as number;
}

const register = (cookie: string, workspaceId: number, body: unknown) =>
  req(cookie, 'POST', `/workspaces/${workspaceId}/sso/providers`, body);

describe('pro workspace SSO', () => {
  beforeEach(resetDb);

  it('registers a SAML provider for a verified domain', async () => {
    const { owner, workspaceId } = await setup();
    await addVerifiedDomain(owner.cookie, workspaceId, 'sso.test');
    const created = await register(owner.cookie, workspaceId, {
      domain: 'sso.test',
      samlConfig: SAML,
    });
    expect(created.status).toBe(201);
    expect(created.data.type).toBe('saml');
    expect(created.data.domainVerified).toBe(true);

    // The row carries the workspace linkage and the server-asserted verification.
    const rows = await db
      .select()
      .from(ssoProvider)
      .where(eq(ssoProvider.providerId, created.data.providerId));
    expect(rows[0].organizationId).toBe(String(workspaceId));
    expect(rows[0].domainVerified).toBe(true);

    const list = await req(owner.cookie, 'GET', `/workspaces/${workspaceId}/sso/providers`);
    expect(list.data).toHaveLength(1);
  });

  it('refuses a domain the workspace has not verified', async () => {
    const { owner, workspaceId } = await setup();
    const unlisted = await register(owner.cookie, workspaceId, {
      domain: 'elsewhere.test',
      samlConfig: SAML,
    });
    expect(unlisted.status).toBe(400);

    await req(owner.cookie, 'POST', `/workspaces/${workspaceId}/email-domains`, {
      domain: 'unverified.test',
    });
    const unverified = await register(owner.cookie, workspaceId, {
      domain: 'unverified.test',
      samlConfig: SAML,
    });
    expect(unverified.status).toBe(400);
  });

  it('refuses non-owners', async () => {
    const { workspaceId } = await setup();
    const stranger = await signUpTestUser({ name: 'Stranger', email: 'stranger@test.dev' });
    const denied = await register(stranger.cookie, workspaceId, {
      domain: 'sso.test',
      samlConfig: SAML,
    });
    expect([403, 404]).toContain(denied.status);
  });

  it('blocks the client-facing registration path', async () => {
    const { owner } = await setup();
    const direct = await req(owner.cookie, 'POST', '/api/auth/sso/register', {
      domain: 'sso.test',
      samlConfig: SAML,
      issuer: 'x',
    });
    expect([401, 403, 404]).toContain(direct.status);
  });

  it('sign-in initiation redirects to the IdP entry point', async () => {
    const { owner, workspaceId } = await setup();
    await addVerifiedDomain(owner.cookie, workspaceId, 'sso.test');
    const created = await register(owner.cookie, workspaceId, {
      domain: 'sso.test',
      samlConfig: SAML,
    });
    expect(created.status).toBe(201);

    const response = await app.handle(
      new Request('http://localhost/api/auth/sign-in/sso', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'someone@sso.test', callbackURL: 'http://localhost/' }),
      }),
    );
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.url ?? body.redirect).toBeTruthy();
    if (body.url) expect(String(body.url)).toContain('idp.example.test');
  });

  it('deletes a provider and frees the domain', async () => {
    const { owner, workspaceId } = await setup();
    const domainId = await addVerifiedDomain(owner.cookie, workspaceId, 'sso.test');
    const created = await register(owner.cookie, workspaceId, {
      domain: 'sso.test',
      samlConfig: SAML,
    });

    // R4: the domain cannot leave while the provider claims it.
    const blocked = await req(
      owner.cookie,
      'DELETE',
      `/workspaces/${workspaceId}/email-domains/${domainId}`,
    );
    expect(blocked.status).toBe(409);

    const gone = await req(
      owner.cookie,
      'DELETE',
      `/workspaces/${workspaceId}/sso/providers/${created.data.providerId}`,
    );
    expect(gone.status).toBe(204);
    const freed = await req(
      owner.cookie,
      'DELETE',
      `/workspaces/${workspaceId}/email-domains/${domainId}`,
    );
    expect(freed.status).toBe(204);
  });
});
