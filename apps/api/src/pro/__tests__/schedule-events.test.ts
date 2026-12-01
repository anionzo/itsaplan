import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { authedApi, type Api, createProject } from '#tests/helpers/app';
import { signUpTestUser } from '#tests/helpers/auth';
import { resetDb } from '#tests/helpers/db';
import { createAgent } from '#tests/helpers/agents';
import {
  setScheduleIssueFilter,
  setScheduleOptionsCheck,
  setScheduleTypes,
} from '#modules/agents/schedules/extension';
import { installScheduleIssueEvents } from '../schedule-issue-events';

// The fork's issue-event schedules. Each test installs the extension the way
// pro/index.ts does at runtime, and the afterEach puts the CE defaults back,
// since the hooks are process-wide.

const schedules = (api: Api, projectKey = 'MKT') => api.projects({ projectKey })['agent-schedules'];

async function setup() {
  const owner = await signUpTestUser({ name: 'Owner' });
  const asOwner = authedApi(owner.cookie);
  await createProject(asOwner, { key: 'MKT', name: 'Marketing' });
  const columns = (await asOwner.projects({ projectKey: 'MKT' }).get()).data!.columns;
  const backlog = columns.find((c) => c.stateType === 'backlog')!;
  const created = await createAgent(asOwner, 'MKT', {
    name: 'Product Bot',
    username: 'product',
    kind: 'external',
  });
  return { owner, asOwner, backlog, columns, agent: created.data!.agent };
}

function createIssue(api: Api, columnId: number, title = 'Checkout flow') {
  return api.projects({ projectKey: 'MKT' }).issues.post({ columnId, title });
}

async function makeSchedule(
  api: Api,
  agentId: number,
  type: string,
  options: Record<string, unknown> = {},
  extra: Record<string, unknown> = {},
) {
  const res = await schedules(api).post({
    agentId,
    name: `${type} ${JSON.stringify(options)} ${JSON.stringify(extra)}`,
    type,
    prompt: 'Triage it.',
    options,
    ...extra,
  });
  if (res.status !== 201)
    throw new Error(`schedule creation failed: ${res.status} ${JSON.stringify(res.error?.value)}`);
  return res;
}

async function runsOf(api: Api, scheduleId: number) {
  return (await schedules(api)({ scheduleId }).runs.get()).data!;
}

describe('pro issue-event schedules', () => {
  beforeEach(async () => {
    await resetDb();
    installScheduleIssueEvents();
  });

  afterEach(() => {
    setScheduleTypes();
    setScheduleOptionsCheck();
    setScheduleIssueFilter();
  });

  it('creates each of the four types and round-trips their options', async () => {
    const { asOwner, agent } = await setup();
    for (const type of [
      'issue.created',
      'issue.assigned',
      'issue.label_added',
      'comment.created',
    ]) {
      const res = await makeSchedule(asOwner, agent.id, type, { maxRunsPerHour: 10 });
      expect(res.status).toBe(201);
      expect(res.data).toMatchObject({ type, cron: null, columnId: null });
      expect(res.data!.options).toEqual({ maxRunsPerHour: 10 });
    }
  });

  it('refuses a bad cap and non-object filters with 400, strips unknown keys', async () => {
    const { asOwner, agent } = await setup();
    const bad = (options: Record<string, unknown>) =>
      schedules(asOwner).post({
        agentId: agent.id,
        name: `bad ${JSON.stringify(options)}`,
        type: 'issue.created',
        options,
      });
    expect((await bad({ maxRunsPerHour: 0 })).status).toBe(400);
    expect((await bad({ maxRunsPerHour: 101 })).status).toBe(400);
    expect((await bad({ filters: 'nope' })).status).toBe(400);
    const stripped = await makeSchedule(asOwner, agent.id, 'issue.created', { unknown: 1 });
    expect(stripped.status).toBe(201);
    expect(stripped.data!.options).toEqual({});
  });

  it('leaves core cron writes untouched by the options check', async () => {
    const { asOwner, agent } = await setup();
    const res = await schedules(asOwner).post({
      agentId: agent.id,
      name: 'Cron',
      cron: '0 9 * * *',
      prompt: 'Daily.',
    });
    expect(res.status).toBe(201);
    expect(res.data!.cron).toBe('0 9 * * *');
  });

  it('queues a run when an issue is created in the schedule project', async () => {
    const { asOwner, backlog, agent } = await setup();
    const schedule = await makeSchedule(asOwner, agent.id, 'issue.created');
    const issue = await createIssue(asOwner, backlog.id);
    expect(issue.status).toBe(201);

    const runs = await runsOf(asOwner, schedule.data!.id);
    expect(runs.length).toBe(1);
    expect(runs[0]).toMatchObject({ trigger: 'event' });
    expect(runs[0].prompt).toContain('was created');
  });

  it('fires issue.assigned when an issue is assigned on update, not on creation', async () => {
    const { owner, asOwner, backlog, agent } = await setup();
    const schedule = await makeSchedule(asOwner, agent.id, 'issue.assigned');

    const created = await createIssue(asOwner, backlog.id);
    await asOwner.issues({ issueId: created.data!.id }).patch({ assigneeUserId: owner.userId });
    const afterAssign = await runsOf(asOwner, schedule.data!.id);
    expect(afterAssign.length).toBe(1);

    const withAssignee = await asOwner
      .projects({ projectKey: 'MKT' })
      .issues.post({ columnId: backlog.id, title: 'Pre-assigned', assigneeUserId: owner.userId });
    expect(withAssignee.status).toBe(201);
    const afterCreate = await runsOf(asOwner, schedule.data!.id);
    expect(afterCreate.length).toBe(1);
  });

  it('fires on a label added, not on a removal-only change', async () => {
    const { asOwner, backlog, agent } = await setup();
    const schedule = await makeSchedule(asOwner, agent.id, 'issue.label_added');
    const label = await asOwner.projects({ projectKey: 'MKT' }).labels.post({ name: 'urgent' });
    expect(label.status).toBe(201);
    const created = await createIssue(asOwner, backlog.id);

    await asOwner.issues({ issueId: created.data!.id }).patch({ labelIds: [label.data!.id] });
    expect((await runsOf(asOwner, schedule.data!.id)).length).toBe(1);

    await asOwner.issues({ issueId: created.data!.id }).patch({ labelIds: [] });
    expect((await runsOf(asOwner, schedule.data!.id)).length).toBe(1);
  });

  it('queues a run on a person’s comment, but never on an agent’s', async () => {
    const { asOwner, backlog, agent } = await setup();
    const schedule = await makeSchedule(asOwner, agent.id, 'comment.created');
    const created = await createIssue(asOwner, backlog.id);

    await asOwner.issues({ issueId: created.data!.id }).comments.post({ body: 'looks good' });
    expect((await runsOf(asOwner, schedule.data!.id)).length).toBe(1);

    // The schedule's own agent is a bot user; a comment written as it must queue nothing.
    const { db, aiAgent } = await import('@repo/db');
    const { eq } = await import('drizzle-orm');
    const [bot] = await db
      .select({ userId: aiAgent.userId })
      .from(aiAgent)
      .where(eq(aiAgent.id, agent.id));
    const { createComment } = await import('#modules/issues/activity');
    await createComment({ issueId: created.data!.id, actorUserId: bot.userId, body: 'agent note' });
    expect((await runsOf(asOwner, schedule.data!.id)).length).toBe(1);
  });

  it('filters which issues start a run, and an empty filter passes all', async () => {
    const { asOwner, backlog, agent } = await setup();
    const filtered = await makeSchedule(asOwner, agent.id, 'issue.created', {
      filters: {
        conditions: [{ field: 'priority', op: 'is', values: ['urgent'] }],
      },
    });
    const plain = await makeSchedule(asOwner, agent.id, 'issue.created', { filters: {} });

    await asOwner
      .projects({ projectKey: 'MKT' })
      .issues.post({ columnId: backlog.id, title: 'Low key' });
    expect((await runsOf(asOwner, filtered.data!.id)).length).toBe(0);
    expect((await runsOf(asOwner, plain.data!.id)).length).toBe(1);

    await asOwner
      .projects({ projectKey: 'MKT' })
      .issues.post({ columnId: backlog.id, title: 'On fire', priority: 'urgent' });
    expect((await runsOf(asOwner, filtered.data!.id)).length).toBe(1);
    expect((await runsOf(asOwner, plain.data!.id)).length).toBe(2);
  });

  it('stops queueing at the cap and resumes after the window', async () => {
    const { asOwner, backlog, agent } = await setup();
    const schedule = await makeSchedule(asOwner, agent.id, 'issue.created', { maxRunsPerHour: 2 });

    for (const title of ['One', 'Two', 'Three']) {
      await createIssue(asOwner, backlog.id, title);
    }
    expect((await runsOf(asOwner, schedule.data!.id)).length).toBe(2);

    // Slide the queued runs out of the window and the cap lifts.
    const { db, agentRun } = await import('@repo/db');
    const { sql } = await import('drizzle-orm');
    await db
      .update(agentRun)
      .set({ nextAttemptAt: sql`now() - interval '2 hours'` })
      .execute();
    await createIssue(asOwner, backlog.id, 'Four');
    expect((await runsOf(asOwner, schedule.data!.id)).length).toBe(3);
  });

  it('honors delaySec on the queued run', async () => {
    const { asOwner, backlog, agent } = await setup();
    const schedule = await makeSchedule(asOwner, agent.id, 'issue.created', {}, { delaySec: 300 });
    await createIssue(asOwner, backlog.id);

    const { db, agentRun } = await import('@repo/db');
    const rows = await db.select().from(agentRun);
    expect(rows.length).toBe(1);
    const delayMs = rows[0].nextAttemptAt.getTime() - Date.now();
    expect(delayMs).toBeGreaterThan(240_000);
    expect(delayMs).toBeLessThan(360_000);
    expect(schedule.data!.delaySec).toBe(300);
  });
  it("remaps the filter's label ids when the project is copied", async () => {
    const { asOwner, agent } = await setup();
    const label = (
      await asOwner.projects({ projectKey: 'MKT' }).labels.post({ name: 'bug', color: '#ff0000' })
    ).data!;
    await makeSchedule(asOwner, agent.id, 'issue.created', {
      filters: { conditions: [{ id: 'c1', field: 'labels', op: 'is', values: [label.id] }] },
    });

    const res = await asOwner.projects({ projectKey: 'MKT' }).copy.post({
      key: 'DST',
      name: 'Destination',
      include: { schedules: true, labels: true },
    });
    expect(res.status).toBe(201);

    const copiedLabel = (await asOwner.projects({ projectKey: 'DST' }).get()).data!.labels.find(
      (l) => l.name === 'bug',
    )!;
    expect(copiedLabel.id).not.toBe(label.id);
    const copied = (await schedules(asOwner, 'DST').get()).data!.items;
    expect(copied).toHaveLength(1);
    const filters = copied[0].options.filters as {
      conditions: { field: string; values: unknown[] }[];
    };
    expect(filters.conditions[0].field).toBe('labels');
    expect(filters.conditions[0].values).toEqual([copiedLabel.id]);
  });
});
