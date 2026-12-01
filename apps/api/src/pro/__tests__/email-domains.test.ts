import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { app, authedApi } from '#tests/helpers/app';
import { signUpTestUser } from '#tests/helpers/auth';
import { resetDb } from '#tests/helpers/db';
import { setInviteEmailPolicy, isInviteEmailAllowed } from '#modules/invites/email-policy';
import { setScimEmailPolicy, isScimEmailAllowed } from '#modules/scim/email-policy';
import { installEmailDomainPolicies } from '../email-domains';

// The fork's workspace email domains. Policies are process-wide hooks: each test
// installs them the way pro/index.ts does at runtime, and the afterEach puts the
// CE defaults back. The routes are this build's own, outside the typed planner
// surface, so plain requests through app.handle drive them.

interface DomainRow {
  id: number;
  domain: string;
  verified: boolean;
  verificationToken: string;
}

async function req<T = DomainRow>(
  cookie: string,
  method: string,
  path: string,
  body?: unknown,
): Promise<{ status: number; data: T }> {
  const response = await app.handle(
    new Request(`http://localhost${path}`, {
      method,
      headers: { cookie, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );
  const text = await response.text();
  return { status: response.status, data: (text ? JSON.parse(text) : null) as T };
}

const domains = (cookie: string, workspaceId: number) => ({
  list: () => req<DomainRow[]>(cookie, 'GET', `/workspaces/${workspaceId}/email-domains`),
  add: (domain: string) =>
    req(cookie, 'POST', `/workspaces/${workspaceId}/email-domains`, { domain }),
  remove: (domainId: number) =>
    req(cookie, 'DELETE', `/workspaces/${workspaceId}/email-domains/${domainId}`),
  verify: (domainId: number) =>
    req(cookie, 'POST', `/workspaces/${workspaceId}/email-domains/${domainId}/verify`),
});

async function setup() {
  const owner = await signUpTestUser({ name: 'Root' });
  const ownerApi = authedApi(owner.cookie);
  const team = await ownerApi.teams.post({
    name: 'Scoped team',
    slug: 'scoped',
    workspaceId: (await ownerApi.workspaces.get()).data![0].id,
  });
  const workspaceId = team.data!.workspaceId;
  return { owner, ownerApi, teamId: team.data!.id, workspaceId };
}

describe('pro workspace email domains', () => {
  beforeEach(async () => {
    await resetDb();
    installEmailDomainPolicies();
  });

  afterEach(() => {
    setInviteEmailPolicy();
    setScimEmailPolicy();
  });

  it('adds, lists and removes a domain, normalized to lowercase', async () => {
    const { owner, workspaceId } = await setup();
    const created = await domains(owner.cookie, workspaceId).add('Example.COM');
    expect(created.status).toBe(201);
    expect(created.data).toMatchObject({ domain: 'example.com', verified: false });
    expect(created.data.verificationToken).toHaveLength(32);

    const listed = await domains(owner.cookie, workspaceId).list();
    expect(listed.data).toHaveLength(1);

    const removed = await domains(owner.cookie, workspaceId).remove(created.data.id);
    expect(removed.status).toBe(204);
    expect((await domains(owner.cookie, workspaceId).list()).data).toHaveLength(0);
  });

  it('refuses a duplicate and a non-domain with 409 and 400', async () => {
    const { owner, workspaceId } = await setup();
    await domains(owner.cookie, workspaceId).add('example.com');
    expect((await domains(owner.cookie, workspaceId).add('example.com')).status).toBe(409);
    expect((await domains(owner.cookie, workspaceId).add('not a domain')).status).toBe(400);
  });

  it('answers an admin 403 and a stranger 404', async () => {
    const { ownerApi, workspaceId, teamId } = await setup();
    const person = await signUpTestUser({ team: false });
    const invite = await ownerApi.teams({ teamId }).invites.post({
      email: person.email,
      role: 'member',
    });
    await authedApi(person.cookie).invites({ token: invite.data!.token }).accept.post();
    await ownerApi.workspaces({ workspaceId }).managers.post({ userId: person.userId });

    expect((await domains(person.cookie, workspaceId).list()).status).toBe(403);
    const stranger = await signUpTestUser({ team: false });
    expect((await domains(stranger.cookie, workspaceId).list()).status).toBe(404);
  });

  it('restricts invites to the listed domains once the list is non-empty', async () => {
    const { owner, ownerApi, workspaceId, teamId } = await setup();
    await domains(owner.cookie, workspaceId).add('example.com');

    const refused = await ownerApi.teams({ teamId }).invites.post({
      email: 'outsider@other.org',
      role: 'member',
    });
    expect(refused.status).toBe(400);

    const allowed = await ownerApi.teams({ teamId }).invites.post({
      email: 'newbie@example.com',
      role: 'member',
    });
    expect(allowed.status).toBe(201);
  });

  it('lets an address with an existing account in whatever the domains', async () => {
    const { owner, ownerApi, workspaceId, teamId } = await setup();
    await domains(owner.cookie, workspaceId).add('example.com');
    const person = await signUpTestUser({ team: false });

    const invite = await ownerApi.teams({ teamId }).invites.post({
      email: person.email,
      role: 'member',
    });
    expect(invite.status).toBe(201);
  });

  it('falls back to the instance behavior while the list is empty', async () => {
    const { ownerApi, teamId } = await setup();
    const invite = await ownerApi.teams({ teamId }).invites.post({
      email: 'outsider@other.org',
      role: 'member',
    });
    expect(invite.status).toBe(201);
  });

  it('restricts SCIM provisioning to the listed domains', async () => {
    const { owner, workspaceId } = await setup();
    expect(await isScimEmailAllowed(workspaceId, 'anyone@other.org')).toBe(true);

    await domains(owner.cookie, workspaceId).add('example.com');
    expect(await isScimEmailAllowed(workspaceId, 'anyone@other.org')).toBe(false);
    expect(await isScimEmailAllowed(workspaceId, 'newbie@example.com')).toBe(true);
    expect(await isScimEmailAllowed(null, 'anyone@other.org')).toBe(true);
  });

  it('checks invites through the installed policy with the team workspace resolved', async () => {
    const { owner, workspaceId, teamId } = await setup();
    await domains(owner.cookie, workspaceId).add('example.com');
    expect(await isInviteEmailAllowed(teamId, 'outsider@other.org', false)).toBe(false);
    expect(await isInviteEmailAllowed(teamId, 'newbie@example.com', false)).toBe(true);
    expect(await isInviteEmailAllowed(teamId, 'outsider@other.org', true)).toBe(true);
  });

  it('answers the verify instructions and refuses an unverified domain', async () => {
    const { owner, workspaceId } = await setup();
    const created = (await domains(owner.cookie, workspaceId).add('example.com')).data;
    const res = await domains(owner.cookie, workspaceId).verify(created.id);
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.data)).toContain('itsaplan-verify=');
    expect(JSON.stringify(res.data)).toContain(created.verificationToken);
    const still = (await domains(owner.cookie, workspaceId).list()).data[0];
    expect(still.verified).toBe(false);
  });
});
