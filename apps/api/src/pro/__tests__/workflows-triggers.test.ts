import { describe, it, expect, beforeEach, afterEach } from 'bun:test';
import { db, agentRun } from '@repo/db';
import { eq, sql } from 'drizzle-orm';
import { authedApi, createProject, type Api } from '#tests/helpers/app';
import { signUpTestUser } from '#tests/helpers/auth';
import { resetDb } from '#tests/helpers/db';
import { createAgent } from '#tests/helpers/agents';
import { createCredential } from '#tests/helpers/integrations';
import { processAgentRuns } from '#modules/agents/core/run-poller';
import { getMastra } from '#modules/agents/core/runtime/observability';
import { setWebhookEvents } from '#modules/webhooks/service';
import { advanceWorkflowRuns } from '../workflows/engine';
import { startDueCronWorkflows, installWorkflowTriggers } from '../workflows/triggers';
import { workflow, workflowRun } from '../workflows/tables';

// The M2 automatic triggers: cron schedules and issue events. The fake model
// is the one of workflows.test.ts; most tests only assert a run was queued, so
// the script stays empty and the queue is never drained.

function reply(): Response {
  return Response.json({
    id: 'x',
    object: 'chat.completion',
    created: 0,
    model: 'm',
    choices: [
      {
        index: 0,
        finish_reason: 'stop',
        message: { role: 'assistant', content: 'Done.\n\n```verdict\nverdict: pass\n```' },
      },
    ],
    usage: { prompt_tokens: 3, completion_tokens: 2, total_tokens: 5 },
  });
}

describe('workflow triggers', () => {
  let endpoint: ReturnType<typeof Bun.serve>;

  beforeEach(async () => {
    await resetDb();
    installWorkflowTriggers();
    endpoint = Bun.serve({ port: 0, fetch: async () => reply() });
  });

  afterEach(async () => {
    await endpoint.stop(true);
    await getMastra().observability.flush();
    // installWorkflowTriggers registers the finish webhook event; the list is
    // process-wide and another file asserts the CE default exactly.
    setWebhookEvents();
  });

  async function setup() {
    const owner = await signUpTestUser({ name: 'Owner' });
    const asOwner = authedApi(owner.cookie);
    await createProject(asOwner, { key: 'MKT', name: 'Marketing' });
    const columns = (await asOwner.projects({ projectKey: 'MKT' }).get()).data!.columns;
    const backlog = columns.find((c) => c.stateType === 'backlog')!;
    const credentialId = await createCredential(asOwner, 'MKT', {
      integrationKey: 'openai-compatible',
      credential: { apiKey: 'sk-test', baseUrl: `http://localhost:${endpoint.port}/v1` },
    });
    const agent = (
      await createAgent(asOwner, 'MKT', {
        name: 'Writer',
        username: 'writer',
        kind: 'internal',
        modelCredentialId: credentialId,
        model: 'any-model',
      })
    ).data!.agent;
    return { owner, asOwner, backlog, agent };
  }

  async function createWorkflow(
    asOwner: Api,
    agentId: number,
    extra: Record<string, unknown> = {},
  ) {
    return asOwner.projects({ projectKey: 'MKT' }).workflows.post({
      name: `Pipeline ${JSON.stringify(extra)}`,
      steps: [{ agentId, name: 'Write', prompt: 'Write the text.' }],
      ...extra,
    });
  }

  async function dueNow(workflowId: number): Promise<void> {
    await db
      .update(workflow)
      .set({ cronNextRunAt: sql`now() - interval '1 minute'` })
      .where(eq(workflow.id, workflowId));
  }

  async function runsOf(workflowId: number) {
    return db.select().from(workflowRun).where(eq(workflowRun.workflowId, workflowId));
  }

  it('stores the cron and the trigger events, and validates both', async () => {
    const { asOwner, agent } = await setup();
    const created = await createWorkflow(asOwner, agent.id, {
      cron: '0 9 * * *',
      triggerEvents: ['issue.created', 'comment.created'],
    });
    expect(created.status).toBe(201);
    expect(created.data!.cron).toBe('0 9 * * *');
    expect(created.data!.cronNextRunAt).not.toBeNull();
    expect(created.data!.triggerEvents).toEqual(['issue.created', 'comment.created']);

    expect((await createWorkflow(asOwner, agent.id, { cron: 'not a cron' })).status).toBe(400);
    expect(
      (await createWorkflow(asOwner, agent.id, { triggerEvents: ['issue.deleted'] })).status,
    ).toBe(400);

    // Patch validation behaves the same, and null clears the cron.
    const badPatch = await asOwner
      .projects({ projectKey: 'MKT' })
      .workflows({ workflowId: created.data!.id })
      .patch({ cron: 'bogus' });
    expect(badPatch.status).toBe(400);
    const cleared = await asOwner
      .projects({ projectKey: 'MKT' })
      .workflows({ workflowId: created.data!.id })
      .patch({ cron: null, triggerEvents: [] });
    expect(cleared.status).toBe(200);
    expect(cleared.data!.cron).toBeNull();
    expect(cleared.data!.cronNextRunAt).toBeNull();
    expect(cleared.data!.triggerEvents).toEqual([]);
  });

  it('starts a cron run for a due workflow exactly once and advances the due time', async () => {
    const { asOwner, agent } = await setup();
    const created = await createWorkflow(asOwner, agent.id, { cron: '0 9 * * *' });
    const workflowId = created.data!.id;
    await dueNow(workflowId);

    await startDueCronWorkflows();
    const runs = await runsOf(workflowId);
    expect(runs).toHaveLength(1);
    expect(runs[0].trigger).toBe('cron');
    expect(runs[0].issueId).toBeNull();

    // The first step is queued as an ordinary agent run of trigger 'event'.
    const queued = await db.select().from(agentRun).where(eq(agentRun.agentId, agent.id));
    expect(queued).toHaveLength(1);

    // The next due time moved past the tick, so a second pass starts nothing.
    const [row] = await db.select().from(workflow).where(eq(workflow.id, workflowId));
    expect(row!.cronNextRunAt!.getTime()).toBeGreaterThan(Date.now());
    await startDueCronWorkflows();
    expect(await runsOf(workflowId)).toHaveLength(1);
  });

  it('runs a cron-started chain to completion through the engine', async () => {
    const { asOwner, agent } = await setup();
    const created = await createWorkflow(asOwner, agent.id, { cron: '0 9 * * *' });
    const workflowId = created.data!.id;
    await dueNow(workflowId);
    await startDueCronWorkflows();
    const [run] = await runsOf(workflowId);

    for (let i = 0; i < 20; i++) {
      await processAgentRuns();
      await advanceWorkflowRuns();
      const detail = await asOwner['workflow-runs']({ runId: run!.id }).get();
      if (detail.data!.status !== 'running') {
        expect(detail.data!.status).toBe('done');
        expect(detail.data!.trigger).toBe('cron');
        return;
      }
    }
    throw new Error('cron run never finished');
  });

  it('does not fire the cron of a disabled workflow, nor one without a due time', async () => {
    const { asOwner, agent } = await setup();
    const disabled = await createWorkflow(asOwner, agent.id, {
      cron: '0 9 * * *',
      enabled: false,
    });
    expect(disabled.status).toBe(201);
    await dueNow(disabled.data!.id);
    // A workflow without a cron never enters the poll at all.
    const manual = await createWorkflow(asOwner, agent.id, {});
    await startDueCronWorkflows();
    expect(await runsOf(disabled.data!.id)).toHaveLength(0);
    expect(await runsOf(manual.data!.id)).toHaveLength(0);
  });

  it('starts a run with the issue as context when the armed issue event fires', async () => {
    const { asOwner, backlog, agent } = await setup();
    const created = await createWorkflow(asOwner, agent.id, {
      triggerEvents: ['issue.created'],
    });
    const workflowId = created.data!.id;

    const issue = await asOwner
      .projects({ projectKey: 'MKT' })
      .issues.post({ columnId: backlog.id, title: 'Checkout flow' });
    expect(issue.status).toBe(201);

    const runs = await runsOf(workflowId);
    expect(runs).toHaveLength(1);
    expect(runs[0].trigger).toBe('event');
    expect(runs[0].issueId).toBe(issue.data!.id);

    // The first step's input names the work item, as a manual run with an issue does.
    const detail = await asOwner['workflow-runs']({ runId: runs[0].id }).get();
    expect(detail.data!.steps[0].input).toContain('Checkout flow');
    expect(detail.data!.steps[0].input).toContain('MKT-');
  });

  it('starts one run per issue when one event covers several', async () => {
    const { asOwner, backlog, agent } = await setup();
    const created = await createWorkflow(asOwner, agent.id, {
      triggerEvents: ['issue.created'],
    });
    for (const title of ['One', 'Two']) {
      await asOwner.projects({ projectKey: 'MKT' }).issues.post({ columnId: backlog.id, title });
    }
    expect(await runsOf(created.data!.id)).toHaveLength(2);
  });

  it('fires nothing for a disabled workflow or an event it is not armed for', async () => {
    const { asOwner, backlog, agent } = await setup();
    const disabled = await createWorkflow(asOwner, agent.id, {
      triggerEvents: ['issue.created'],
      enabled: false,
    });
    const otherEvents = await createWorkflow(asOwner, agent.id, {
      triggerEvents: ['comment.created'],
    });
    await asOwner
      .projects({ projectKey: 'MKT' })
      .issues.post({ columnId: backlog.id, title: 'Hi' });
    expect(await runsOf(disabled.data!.id)).toHaveLength(0);
    expect(await runsOf(otherEvents.data!.id)).toHaveLength(0);
  });

  it('is a no-op when the armed workflow has no steps left', async () => {
    const { asOwner, backlog, agent } = await setup();
    const created = await createWorkflow(asOwner, agent.id, {
      triggerEvents: ['issue.created'],
    });
    const workflowId = created.data!.id;
    // The API never writes a step-less workflow, so remove the row directly.
    const { workflowStep } = await import('../workflows/tables');
    await db.delete(workflowStep).where(eq(workflowStep.workflowId, workflowId));
    await asOwner
      .projects({ projectKey: 'MKT' })
      .issues.post({ columnId: backlog.id, title: 'Hi' });
    expect(await runsOf(workflowId)).toHaveLength(0);
  });
});
