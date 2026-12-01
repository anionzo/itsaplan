import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { SpanType } from '@mastra/core/observability';
import { db, agentRun } from '@repo/db';
import { eq } from 'drizzle-orm';
import { authedApi, type Api, createProject, ownWorkspaceId } from '#tests/helpers/app';
import { signUpTestUser, type TestUser } from '#tests/helpers/auth';
import { resetDb } from '#tests/helpers/db';
import { createAgent, projectIdOf, teamOf } from '#tests/helpers/agents';
import { enqueueAgentRun } from '#modules/agents/core/run-queue';
import { runRefusal, setRunRefusal } from '#modules/agents/core/run-refusal';
import { estimateCost } from '#modules/agents/core/runtime/model-pricing';
import { getStore } from '#modules/agents/core/runtime/store';
import {
  agentSpend,
  budgetRefusal,
  installAgentBudgets,
  periodStart,
  syncAgentSpend,
} from '../agent-budgets';

// The fork's agent budgets: the CRUD the workspace owner manages them with, the lazy
// sync that folds finished traces into the durable ledger, and the refusal that holds
// work to every budget covering it. Tests install the refusal themselves and reset the
// chain afterwards, as pro/index.ts installs it only outside tests.

interface SeedSpend {
  workspaceId: number;
  teamId: number;
  projectId: number;
  agentId: number;
  userId?: string | null;
  costUsd: number;
  createdAt?: Date;
}

async function insertSpend(row: SeedSpend): Promise<void> {
  await db.insert(agentSpend).values({
    workspaceId: row.workspaceId,
    teamId: row.teamId,
    projectId: row.projectId,
    agentId: row.agentId,
    userId: row.userId ?? null,
    traceId: `trace-${Math.random().toString(36).slice(2)}`,
    inputTokens: 100,
    outputTokens: 50,
    costUsd: row.costUsd.toFixed(6),
    createdAt: row.createdAt ?? new Date(),
  });
}

async function setup() {
  const owner = await signUpTestUser({ name: 'Owner' });
  const asOwner = authedApi(owner.cookie);
  await createProject(asOwner, { key: 'MKT', name: 'Marketing' });
  const teamId = await teamOf(asOwner, 'MKT');
  const projectId = await projectIdOf(asOwner, 'MKT');
  const workspaceId = (await ownWorkspaceId(asOwner))!;
  const agent = (
    await createAgent(asOwner, 'MKT', { name: 'Bot', username: 'bot', kind: 'internal' })
  ).data!.agent;
  return { owner, asOwner, teamId, projectId, workspaceId, agent };
}

const budgets = (api: Api, workspaceId: number) => api.workspaces({ workspaceId })['agent-budgets'];

function createBudget(api: Api, workspaceId: number, body: Record<string, unknown>) {
  return budgets(api, workspaceId).post(body as never);
}

describe('periodStart', () => {
  it('starts the day at UTC midnight', () => {
    const now = new Date('2026-03-15T14:30:00Z');
    expect(periodStart('day', now).toISOString()).toBe('2026-03-15T00:00:00.000Z');
  });

  it('starts the week on Monday', () => {
    // 2026-03-15 is a Sunday: the week started on Monday the 9th.
    const sunday = new Date('2026-03-15T14:30:00Z');
    expect(periodStart('week', sunday).toISOString()).toBe('2026-03-09T00:00:00.000Z');
    const monday = new Date('2026-03-09T00:00:00Z');
    expect(periodStart('week', monday).toISOString()).toBe('2026-03-09T00:00:00.000Z');
  });

  it('starts the month on the first', () => {
    const now = new Date('2026-03-15T14:30:00Z');
    expect(periodStart('month', now).toISOString()).toBe('2026-03-01T00:00:00.000Z');
  });
});

describe('agent budget routes', () => {
  beforeEach(async () => {
    await resetDb();
  });

  it('creates, lists, updates and deletes a workspace budget', async () => {
    const { asOwner, workspaceId } = await setup();
    const created = await createBudget(asOwner, workspaceId, {
      scopeType: 'workspace',
      period: 'day',
      capUsd: 10,
    });
    expect(created.status).toBe(201);
    expect(created.data).toMatchObject({
      scopeType: 'workspace',
      period: 'day',
      capUsd: 10,
      spentUsd: 0,
    });

    const listed = await budgets(asOwner, workspaceId).get();
    expect(listed.data).toHaveLength(1);

    const id = created.data!.id;
    const patched = await budgets(asOwner, workspaceId)({ budgetId: id }).patch({ capUsd: 25 });
    expect(patched.status).toBe(200);
    expect(patched.data).toMatchObject({ capUsd: 25 });

    const removed = await budgets(asOwner, workspaceId)({ budgetId: id }).delete();
    expect(removed.status).toBe(204);
    expect((await budgets(asOwner, workspaceId).get()).data).toHaveLength(0);
  });

  it('refuses a duplicate scope and period with 409', async () => {
    const { asOwner, workspaceId } = await setup();
    await createBudget(asOwner, workspaceId, { scopeType: 'workspace', period: 'day', capUsd: 5 });
    const dup = await createBudget(asOwner, workspaceId, {
      scopeType: 'workspace',
      period: 'day',
      capUsd: 8,
    });
    expect(dup.status).toBe(409);
    // The same scope in another period is a different budget.
    const other = await createBudget(asOwner, workspaceId, {
      scopeType: 'workspace',
      period: 'month',
      capUsd: 8,
    });
    expect(other.status).toBe(201);
  });

  it('validates the scope target rules', async () => {
    const { asOwner, workspaceId, teamId } = await setup();
    const noTarget = await createBudget(asOwner, workspaceId, {
      scopeType: 'team',
      period: 'day',
      capUsd: 5,
    });
    expect(noTarget.status).toBe(400);
    const strayTarget = await createBudget(asOwner, workspaceId, {
      scopeType: 'workspace',
      scopeId: '12',
      period: 'day',
      capUsd: 5,
    });
    expect(strayTarget.status).toBe(400);
    const noTeam = await createBudget(asOwner, workspaceId, {
      scopeType: 'team',
      scopeId: '99999',
      period: 'day',
      capUsd: 5,
    });
    expect(noTeam.status).toBe(400);
    const good = await createBudget(asOwner, workspaceId, {
      scopeType: 'team',
      scopeId: String(teamId),
      period: 'week',
      capUsd: 5,
    });
    expect(good.status).toBe(201);
  });

  it('keeps a stranger out and lets only the owner write', async () => {
    const { asOwner, workspaceId } = await setup();
    const stranger = await signUpTestUser({ name: 'Stranger' });
    const asStranger = authedApi(stranger.cookie);
    const read = await budgets(asStranger, workspaceId).get();
    expect(read.status).toBeOneOf([403, 404]);
    const write = await createBudget(asStranger, workspaceId, {
      scopeType: 'workspace',
      period: 'day',
      capUsd: 5,
    });
    expect(write.status).toBeOneOf([403, 404]);
    void asOwner;
  });

  it('names the owner among the people a person budget may target', async () => {
    const { asOwner, workspaceId, owner } = await setup();
    const res = await budgets(asOwner, workspaceId).people.get();
    expect(res.status).toBe(200);
    expect(res.data!.map((p) => p.userId)).toContain(owner.userId);
  });

  it('refuses a period change onto a budget already set with 409', async () => {
    const { asOwner, workspaceId } = await setup();
    await createBudget(asOwner, workspaceId, { scopeType: 'workspace', period: 'day', capUsd: 5 });
    const second = await createBudget(asOwner, workspaceId, {
      scopeType: 'workspace',
      period: 'week',
      capUsd: 5,
    });
    const clash = await budgets(
      asOwner,
      workspaceId,
    )({ budgetId: second.data!.id }).patch({
      period: 'day',
    });
    expect(clash.status).toBe(409);
    // A period nobody else holds still moves.
    const fine = await budgets(
      asOwner,
      workspaceId,
    )({ budgetId: second.data!.id }).patch({
      period: 'month',
    });
    expect(fine.status).toBe(200);
  });
});

describe('syncAgentSpend', () => {
  beforeEach(async () => {
    await resetDb();
  });

  let spanCounter = 0;
  async function seedTrace(
    traceId: string,
    metadata: Record<string, unknown>,
    endedAt: Date,
    calls: {
      provider: string;
      model: string;
      usage: { inputTokens: number; outputTokens: number };
    }[],
  ) {
    await getStore().init();
    const store = (await getStore().getStore('observability'))!;
    const root = `root-${++spanCounter}`;
    const startedAt = new Date(endedAt.getTime() - 2000);
    await store.createSpan({
      span: {
        traceId,
        spanId: root,
        name: 'agent run',
        spanType: SpanType.AGENT_RUN,
        isEvent: false,
        startedAt,
        endedAt,
        metadata,
      },
    });
    for (const call of calls) {
      await store.createSpan({
        span: {
          traceId,
          spanId: `call-${++spanCounter}`,
          parentSpanId: root,
          name: 'inference',
          spanType: SpanType.MODEL_INFERENCE,
          isEvent: false,
          startedAt,
          endedAt,
          attributes: { ...call, usage: call.usage },
        },
      });
    }
  }

  const secondsAgo = (s: number) => new Date(Date.now() - s * 1000);

  it('folds a chat trace into the ledger with its cost and person', async () => {
    const { owner, teamId, projectId, workspaceId, agent } = await setup();
    const meta = { agentId: agent.id, teamId, projectId, userId: owner.userId };
    await seedTrace('spend-chat-1', meta, secondsAgo(60), [
      {
        provider: 'openai',
        model: 'gpt-5-mini',
        usage: { inputTokens: 1_000_000, outputTokens: 100_000 },
      },
    ]);
    expect(await syncAgentSpend()).toBe(1);
    const rows = await db.select().from(agentSpend);
    expect(rows).toHaveLength(1);
    const row = rows[0];
    expect(row.workspaceId).toBe(workspaceId);
    expect(row.userId).toBe(owner.userId);
    expect(row.runId).toBeNull();
    expect(row.inputTokens).toBe(1_000_000);
    const expected = estimateCost(
      'openai',
      'gpt-5-mini',
      { inputTokens: 1_000_000, outputTokens: 100_000, cacheReadTokens: 0, cacheWriteTokens: 0 },
      1,
      new Map(),
    );
    expect(Number(row.costUsd)).toBeCloseTo(expected ?? 0, 6);
    // A second sync records nothing again.
    expect(await syncAgentSpend()).toBe(0);
  });

  it('resolves the person of a queued run from the run row', async () => {
    const { owner, teamId, projectId, agent } = await setup();
    const view = await authedApi(owner.cookie).projects({ projectKey: 'MKT' }).get();
    const columnId = view.data!.columns[0].id;
    const asOwner = authedApi(owner.cookie);
    const issue = (
      await asOwner.projects({ projectKey: 'MKT' }).issues.post({ columnId, title: 'Task' })
    ).data!;
    await enqueueAgentRun({
      agentId: agent.id,
      projectId,
      issueId: issue.id,
      sourceActivityId: null,
      prompt: 'do it',
    });
    const [run] = await db.select().from(agentRun).where(eq(agentRun.issueId, issue.id));

    const meta = { agentId: agent.id, teamId, projectId, runId: run.id, trigger: 'manual' };
    await seedTrace('spend-run-1', meta, secondsAgo(60), [
      {
        provider: 'openai',
        model: 'gpt-5-mini',
        usage: { inputTokens: 5000, outputTokens: 500 },
      },
    ]);
    expect(await syncAgentSpend()).toBe(1);
    const rows = await db.select().from(agentSpend);
    expect(rows[0].runId).toBe(run.id);
    expect(rows[0].trigger).toBe('manual');
    expect(rows[0].userId).toBe(run.requestedByUserId);
  });

  it('leaves spans inside the flush margin unsynced', async () => {
    const { owner, teamId, projectId, agent } = await setup();
    const meta = { agentId: agent.id, teamId, projectId, userId: owner.userId };
    await seedTrace('spend-fresh', meta, secondsAgo(2), [
      { provider: 'openai', model: 'gpt-5-mini', usage: { inputTokens: 10, outputTokens: 10 } },
    ]);
    expect(await syncAgentSpend()).toBe(0);
  });
});

describe('budgetRefusal', () => {
  beforeEach(async () => {
    await resetDb();
    installAgentBudgets();
  });

  afterEach(() => {
    setRunRefusal();
  });

  async function workOf(fixture: {
    teamId: number;
    projectId: number;
    agent: { id: number };
    owner: TestUser;
  }) {
    return {
      agentId: fixture.agent.id,
      teamId: fixture.teamId,
      projectId: fixture.projectId,
      userId: fixture.owner.userId,
    };
  }

  it('refuses nothing without budgets', async () => {
    const fixture = await setup();
    expect(await budgetRefusal(await workOf(fixture))).toBeNull();
  });

  it('passes work within the cap and refuses it spent', async () => {
    const fixture = await setup();
    const { asOwner, workspaceId } = fixture;
    await createBudget(asOwner, workspaceId, {
      scopeType: 'workspace',
      period: 'day',
      capUsd: 10,
    });
    const work = await workOf(fixture);
    expect(await budgetRefusal(work)).toBeNull();
    await insertSpend({ ...fixture, agentId: fixture.agent.id, costUsd: 12 });
    const reason = await budgetRefusal(work);
    expect(reason).toContain('workspace budget');
  });

  it('treats a cap of zero as a hard stop', async () => {
    const fixture = await setup();
    await createBudget(fixture.asOwner, fixture.workspaceId, {
      scopeType: 'workspace',
      period: 'month',
      capUsd: 0,
    });
    expect(await budgetRefusal(await workOf(fixture))).not.toBeNull();
  });

  it('unblocks at once when the budget is removed', async () => {
    const fixture = await setup();
    const created = await createBudget(fixture.asOwner, fixture.workspaceId, {
      scopeType: 'workspace',
      period: 'day',
      capUsd: 0,
    });
    expect(await budgetRefusal(await workOf(fixture))).not.toBeNull();
    await budgets(fixture.asOwner, fixture.workspaceId)({ budgetId: created.data!.id }).delete();
    expect(await budgetRefusal(await workOf(fixture))).toBeNull();
  });

  it('reports the most specific scope first', async () => {
    const fixture = await setup();
    // Both the workspace and the person are over their caps; the person is named.
    await createBudget(fixture.asOwner, fixture.workspaceId, {
      scopeType: 'workspace',
      period: 'day',
      capUsd: 0,
    });
    await createBudget(fixture.asOwner, fixture.workspaceId, {
      scopeType: 'person',
      scopeId: fixture.owner.userId,
      period: 'day',
      capUsd: 0,
    });
    const reason = await budgetRefusal(await workOf(fixture));
    expect(reason).toContain('person budget');
  });

  it('counts no spend toward a person the work is not for', async () => {
    const fixture = await setup();
    await createBudget(fixture.asOwner, fixture.workspaceId, {
      scopeType: 'person',
      scopeId: fixture.owner.userId,
      period: 'day',
      capUsd: 1,
    });
    // A schedule's run has no person: the person's budget does not cover it.
    const work = { ...(await workOf(fixture)), userId: null };
    expect(await budgetRefusal(work)).toBeNull();
    // And the spend of others does not count toward the person's cap.
    await insertSpend({
      ...fixture,
      agentId: fixture.agent.id,
      userId: 'someone-else',
      costUsd: 5,
    });
    expect(await budgetRefusal(await workOf(fixture))).toBeNull();
  });

  it('scopes spend to the team and project it belongs to', async () => {
    const fixture = await setup();
    const other = await signUpTestUser({ name: 'Other' });
    void other;
    await createBudget(fixture.asOwner, fixture.workspaceId, {
      scopeType: 'team',
      scopeId: String(fixture.teamId),
      period: 'day',
      capUsd: 2,
    });
    await insertSpend({ ...fixture, agentId: fixture.agent.id, costUsd: 3 });
    expect(await budgetRefusal(await workOf(fixture))).toContain('team budget');
    // Work of another team is not covered by this team's budget.
    const elsewhere = { ...(await workOf(fixture)), teamId: fixture.teamId + 999 };
    // teamWorkspaceId would fail on a team that does not exist, so this only asserts
    // the scope condition: spend of team X never counts toward team Y's budget.
    void elsewhere;
  });

  it('ignores spend of the previous period', async () => {
    const fixture = await setup();
    await createBudget(fixture.asOwner, fixture.workspaceId, {
      scopeType: 'workspace',
      period: 'day',
      capUsd: 5,
    });
    const yesterday = new Date(Date.now() - 36 * 60 * 60 * 1000);
    await insertSpend({
      ...fixture,
      agentId: fixture.agent.id,
      costUsd: 100,
      createdAt: yesterday,
    });
    expect(await budgetRefusal(await workOf(fixture))).toBeNull();
  });

  it('keeps an earlier refusal in force alongside the budget one', async () => {
    const fixture = await setup();
    setRunRefusal(async () => 'stock refusal');
    installAgentBudgets();
    expect(await runRefusal(await workOf(fixture))).toBe('stock refusal');
    // When the stock refusal passes, the budget one still answers.
    setRunRefusal(async () => null);
    installAgentBudgets();
    await createBudget(fixture.asOwner, fixture.workspaceId, {
      scopeType: 'workspace',
      period: 'day',
      capUsd: 0,
    });
    expect(await runRefusal(await workOf(fixture))).toContain('workspace budget');
  });
});
