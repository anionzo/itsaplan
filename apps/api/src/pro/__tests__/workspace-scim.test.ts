import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { setWorkspaceScim } from '@repo/auth';
import { app, authedApi } from '#tests/helpers/app';
import { signUpTestUser } from '#tests/helpers/auth';
import { resetDb } from '#tests/helpers/db';

async function get(cookie: string, path: string) {
  const response = await app.handle(
    new Request(`http://localhost${path}`, { headers: { cookie } }),
  );
  return { status: response.status, body: await response.text() };
}

describe('pro workspace scim', () => {
  beforeEach(async () => {
    await resetDb();
    setWorkspaceScim();
  });

  afterEach(() => setWorkspaceScim(false));

  // A workspace the owner owns, with a second person in one of its teams, so the
  // pair can be read as owner and, once promoted, as admin.
  async function setup() {
    const owner = await signUpTestUser({ name: 'Root' });
    const ownerApi = authedApi(owner.cookie);
    const person = await signUpTestUser({ team: false });
    const team = await ownerApi.teams.post({
      name: 'Scoped team',
      slug: 'scoped',
      workspaceId: (await ownerApi.workspaces.get()).data![0].id,
    });
    expect(team.status).toBe(201);
    const workspaceId = team.data!.workspaceId;
    const invite = await ownerApi.teams({ teamId: team.data!.id }).invites.post({
      email: person.email,
      role: 'member',
    });
    await authedApi(person.cookie).invites({ token: invite.data!.token }).accept.post();
    return { owner, ownerApi, person, workspaceId };
  }

  it('answers the owner their workspace scim settings', async () => {
    const { owner, workspaceId } = await setup();
    const res = await get(owner.cookie, `/workspaces/${workspaceId}/scim`);
    expect(res.status).toBe(200);
    expect(JSON.parse(res.body)).toMatchObject({ enabled: false, hasToken: false });
  });

  it('answers an admin of the workspace 403', async () => {
    const { ownerApi, person, workspaceId } = await setup();
    const promote = await ownerApi.workspaces({ workspaceId }).managers.post({
      userId: person.userId,
    });
    expect(promote.status).toBe(201);

    const res = await get(person.cookie, `/workspaces/${workspaceId}/scim`);
    expect(res.status).toBe(403);
  });

  it('answers a stranger 404', async () => {
    const { workspaceId } = await setup();
    const stranger = await signUpTestUser({ team: false });
    const res = await get(stranger.cookie, `/workspaces/${workspaceId}/scim`);
    expect(res.status).toBe(404);
  });

  it('answers the owner 403 while the flag is off', async () => {
    setWorkspaceScim(false);
    const { owner, workspaceId } = await setup();
    const res = await get(owner.cookie, `/workspaces/${workspaceId}/scim`);
    expect(res.status).toBe(403);
  });

  it('generates a token that only opens its own workspace', async () => {
    const { owner, workspaceId } = await setup();
    const response = await app.handle(
      new Request(`http://localhost/workspaces/${workspaceId}/scim/token`, {
        method: 'POST',
        headers: { cookie: owner.cookie },
      }),
    );
    expect(response.status).toBe(200);
    const { token } = (await response.json()) as { token: string };
    expect(token).toMatch(/^scim_\d+_/);
    expect(token.startsWith(`scim_${workspaceId}_`)).toBe(true);

    const after = await get(owner.cookie, `/workspaces/${workspaceId}/scim`);
    expect(JSON.parse(after.body)).toMatchObject({ hasToken: true });
  });
});
