import { beforeEach, describe, expect, it } from 'bun:test';
import { authedApi, type Api, createProject, ownWorkspaceId } from '#tests/helpers/app';
import { signUpTestUser } from '#tests/helpers/auth';
import { resetDb } from '#tests/helpers/db';
import { createAgent } from '#tests/helpers/agents';

// The workspace dashboard aggregate: counts across the teams of the workspace, zeros
// for an empty one, and owner/admin-only access.

async function setup() {
  const owner = await signUpTestUser({ name: 'Owner' });
  const asOwner = authedApi(owner.cookie);
  await createProject(asOwner, { key: 'MKT', name: 'Marketing' });
  const workspaceId = await ownWorkspaceId(asOwner);
  return { owner, asOwner, workspaceId };
}

const dashboard = (api: Api, workspaceId: number) => api.workspaces({ workspaceId }).dashboard;

describe('workspace dashboard', () => {
  beforeEach(async () => {
    await resetDb();
  });

  it('counts teams, projects, people and agents of the workspace', async () => {
    const { asOwner, workspaceId } = await setup();
    await createAgent(asOwner, 'MKT', { name: 'Bot', username: 'bot', kind: 'internal' });
    const res = await dashboard(asOwner, workspaceId).get();
    expect(res.status).toBe(200);
    expect(res.data!.summary).toMatchObject({
      teams: 1,
      projects: 1,
      agents: 1,
    });
    expect(res.data!.summary.people).toBeGreaterThanOrEqual(1);
    expect(res.data!.summary.storageBytes).toBe(0);
    // Every block renders, empty data included.
    expect(res.data!.schedules).toEqual([]);
    expect(res.data!.timeLogged).toEqual([]);
    expect(res.data!.activeProjects).toHaveLength(1);
    expect(res.data!.activeProjects[0]).toMatchObject({ key: 'MKT', name: 'Marketing' });
    expect(res.data!.activeTeams).toHaveLength(1);
    expect(res.data!.agents).toHaveProperty('totals');
    expect(res.data!.agents).toHaveProperty('tokensPerDay');
  });

  it('counts open issues only in unclosed columns', async () => {
    const { asOwner, workspaceId } = await setup();
    const view = await asOwner.projects({ projectKey: 'MKT' }).get();
    const columns = view.data!.columns;
    const backlog = columns.find((c) => c.stateType === 'backlog')!;
    const completed = columns.find((c) => c.stateType === 'completed');
    await asOwner
      .projects({ projectKey: 'MKT' })
      .issues.post({ columnId: backlog.id, title: 'Open one' });
    if (completed) {
      await asOwner
        .projects({ projectKey: 'MKT' })
        .issues.post({ columnId: completed.id, title: 'Done one' });
    }
    const res = await dashboard(asOwner, workspaceId).get();
    expect(res.data!.summary.openIssues).toBe(1);
  });

  it('keeps a stranger out', async () => {
    const { workspaceId } = await setup();
    const stranger = await signUpTestUser({ name: 'Stranger' });
    const asStranger = authedApi(stranger.cookie);
    expect((await dashboard(asStranger, workspaceId).get()).status).toBeOneOf([403, 404]);
  });

  it('returns zeros for a workspace with no projects', async () => {
    const owner = await signUpTestUser({ name: 'Owner', team: true });
    const asOwner = authedApi(owner.cookie);
    const workspaceId = await ownWorkspaceId(asOwner);
    const res = await dashboard(asOwner, workspaceId).get();
    expect(res.status).toBe(200);
    expect(res.data!.summary.projects).toBe(0);
    expect(res.data!.summary.openIssues).toBe(0);
    expect(res.data!.activeProjects).toEqual([]);
  });
});
