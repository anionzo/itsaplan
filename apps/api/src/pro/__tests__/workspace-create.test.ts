import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { setAuthSettings } from '@repo/auth';
import { setOwnedWorkspaceLimit } from '#shared/limits';
import { app, authedApi } from '#tests/helpers/app';
import { signUpTestUser } from '#tests/helpers/auth';
import { resetDb } from '#tests/helpers/db';

// The pro routes are merged into the planner at runtime, outside `type App`, so
// Treaty cannot drive them typed; a plain request through app.handle does.
async function postJson(cookie: string, path: string, body: unknown) {
  const response = await app.handle(
    new Request(`http://localhost${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify(body),
    }),
  );
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null };
}

describe('pro workspaces', () => {
  beforeEach(async () => {
    await resetDb();
    setOwnedWorkspaceLimit(0);
  });

  afterEach(() => setOwnedWorkspaceLimit(1));

  describe('POST /workspaces', () => {
    it('creates a workspace owned by its creator and lists it', async () => {
      const person = await signUpTestUser();
      const res = await postJson(person.cookie, '/workspaces', { name: 'Side Project' });
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({ name: 'Side Project', role: 'owner' });

      const list = (await authedApi(person.cookie).workspaces.get()).data!;
      const owned = list.filter((w) => w.role === 'owner').map((w) => w.name);
      expect(owned).toContain('Side Project');
      expect(owned.length).toBe(2);
    });

    it('refuses an empty name and one over 60 characters with 400', async () => {
      const person = await signUpTestUser();
      expect((await postJson(person.cookie, '/workspaces', { name: '' })).status).toBe(400);
      expect((await postJson(person.cookie, '/workspaces', { name: 'x'.repeat(61) })).status).toBe(
        400,
      );
    });

    it('lets one person create several workspaces at once', async () => {
      const person = await signUpTestUser();
      const [a, b] = await Promise.all([
        postJson(person.cookie, '/workspaces', { name: 'One' }),
        postJson(person.cookie, '/workspaces', { name: 'Two' }),
      ]);
      expect(a.status).toBe(201);
      expect(b.status).toBe(201);
    });

    it('refuses a plain user while personal workspaces are off', async () => {
      await signUpTestUser({ name: 'Root' });
      await setAuthSettings({ personalWorkspaces: false });
      const person = await signUpTestUser({ team: false });
      const res = await postJson(person.cookie, '/workspaces', { name: 'Nope' });
      expect(res.status).toBe(403);
    });
  });

  describe('POST /workspaces/:workspaceId/transfer', () => {
    async function setup() {
      const owner = await signUpTestUser({ name: 'Root' });
      const ownerApi = authedApi(owner.cookie);
      const person = await signUpTestUser({ team: false });
      const create = await postJson(owner.cookie, '/workspaces', { name: 'Handover' });
      const workspaceId = create.body.id as number;
      // Only a person in a team of the workspace may become its admin, so the owner
      // makes a team in the new workspace and invites them there.
      const team = await ownerApi.teams.post({
        name: 'Handover team',
        slug: 'handover',
        workspaceId,
      });
      expect(team.status).toBe(201);
      const invite = await ownerApi.teams({ teamId: team.data!.id }).invites.post({
        email: person.email,
        role: 'member',
      });
      await authedApi(person.cookie).invites({ token: invite.data!.token }).accept.post();
      return { owner, ownerApi, person, workspaceId };
    }

    it('hands the workspace to an admin and swaps the roles', async () => {
      const { owner, ownerApi, person, workspaceId } = await setup();
      const promote = await ownerApi.workspaces({ workspaceId }).managers.post({
        userId: person.userId,
      });
      expect(promote.status).toBe(201);

      const res = await postJson(owner.cookie, `/workspaces/${workspaceId}/transfer`, {
        userId: person.userId,
      });
      expect(res.status).toBe(204);

      const ownerList = (await authedApi(owner.cookie).workspaces.get()).data!;
      expect(ownerList.find((w) => w.id === workspaceId)?.role).toBe('admin');
      const personList = (await authedApi(person.cookie).workspaces.get()).data!;
      expect(personList.find((w) => w.id === workspaceId)?.role).toBe('owner');
    });

    it('answers 404 when the target is not an admin of the workspace', async () => {
      const { owner, person, workspaceId } = await setup();
      const res = await postJson(owner.cookie, `/workspaces/${workspaceId}/transfer`, {
        userId: person.userId,
      });
      expect(res.status).toBe(404);
    });

    it('answers 403 for a caller who does not own the workspace', async () => {
      const { ownerApi, person, workspaceId } = await setup();
      await ownerApi.workspaces({ workspaceId }).managers.post({ userId: person.userId });
      const res = await postJson(person.cookie, `/workspaces/${workspaceId}/transfer`, {
        userId: person.userId,
      });
      expect(res.status).toBe(403);
    });
  });
});
