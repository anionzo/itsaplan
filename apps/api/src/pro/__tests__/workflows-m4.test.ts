import { describe, it, expect, beforeEach, afterEach } from 'bun:test';
import { db, agentRun } from '@repo/db';
import { eq } from 'drizzle-orm';
import { app, authedApi, createProject, type Api } from '#tests/helpers/app';
import { signUpTestUser } from '#tests/helpers/auth';
import { resetDb } from '#tests/helpers/db';
import { createAgent } from '#tests/helpers/agents';
import { createCredential } from '#tests/helpers/integrations';
import { routeTools } from '#mcp/generate';
import { processAgentRuns } from '#modules/agents/core/run-poller';
import { getMastra } from '#modules/agents/core/runtime/observability';
import { setWebhookEvents } from '#modules/webhooks/service';
import { advanceWorkflowRuns } from '../workflows/engine';
import { installWorkflowTriggers } from '../workflows/triggers';

// M4: the inbound webhook trigger, cancel/resume and the MCP and webhook-event
// wiring. The fake model is the one of workflows.test.ts.

let script: string[] = [];

function verdictText(verdict: string, notes?: string): string {
  const lines = [`verdict: ${verdict}`];
  if (notes != null) lines.push(`notes: ${notes}`);
  return `Step answer.\n\n\`\`\`verdict\n${lines.join('\n')}\n\`\`\``;
}

function reply(): Response {
  const text = script.length > 0 ? script.shift()! : verdictText('pass');
  return Response.json({
    id: 'x',
    object: 'chat.completion',
    created: 0,
    model: 'm',
    choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: text } }],
    usage: { prompt_tokens: 3, completion_tokens: 2, total_tokens: 5 },
  });
}

// The public route is driven through app.handle: Treaty carries no
// x-forwarded-for, and the rate limit buckets per IP, so each case needs its own.
async function deliver(
  workflowId: number,
  secret: string,
  payload: unknown,
  ip = '10.0.0.1',
): Promise<Response> {
  return app.handle(
    new Request(`http://localhost/webhooks/workflow/${workflowId}/${secret}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
      body: JSON.stringify(payload),
    }),
  );
}

describe('workflow M4', () => {
  let endpoint: ReturnType<typeof Bun.serve>;

  beforeEach(async () => {
    await resetDb();
    script = [];
    installWorkflowTriggers();
    endpoint = Bun.serve({ port: 0, fetch: async () => reply() });
  });

  afterEach(async () => {
    await endpoint.stop(true);
    await getMastra().observability.flush();
    // The extension event list is process-wide and another file asserts the CE
    // default exactly, so the registration never outlives the file.
    setWebhookEvents();
  });

  async function setup() {
    const owner = await signUpTestUser({ name: 'Owner' });
    const asOwner = authedApi(owner.cookie);
    await createProject(asOwner, { key: 'MKT', name: 'Marketing' });
    const credentialId = await createCredential(asOwner, 'MKT', {
      integrationKey: 'openai-compatible',
      credential: { apiKey: 'sk-test', baseUrl: `http://localhost:${endpoint.port}/v1` },
    });
    const makeAgent = async (name: string, username: string) =>
      (
        await createAgent(asOwner, 'MKT', {
          name,
          username,
          kind: 'internal',
          modelCredentialId: credentialId,
          model: 'any-model',
        })
      ).data!.agent;
    const agent1 = await makeAgent('Writer', 'writer');
    const agent2 = await makeAgent('Reviewer', 'reviewer');
    return { owner, asOwner, agent1, agent2 };
  }

  async function createChain(asOwner: Api, agent1: { id: number }, agent2: { id: number }) {
    const created = await asOwner.projects({ projectKey: 'MKT' }).workflows.post({
      name: 'Review pipeline',
      steps: [
        { agentId: agent1.id, name: 'Write', prompt: 'Write the text.' },
        { agentId: agent2.id, name: 'Review', prompt: 'Review the text.' },
      ],
    });
    expect(created.status).toBe(201);
    return created.data!;
  }

  async function armWebhook(asOwner: Api, workflowId: number): Promise<string> {
    const rotated = await asOwner
      .projects({ projectKey: 'MKT' })
      .workflows({ workflowId })
      ['webhook-secret'].post();
    expect(rotated.status).toBe(200);
    return rotated.data!.secret;
  }

  async function runDetail(asOwner: Api, runId: number) {
    const detail = await asOwner['workflow-runs']({ runId }).get();
    expect(detail.status).toBe(200);
    return detail.data!;
  }

  async function driveRun(asOwner: Api, runId: number, maxIterations = 80) {
    for (let i = 0; i < maxIterations; i++) {
      await processAgentRuns();
      await advanceWorkflowRuns();
      const detail = await runDetail(asOwner, runId);
      if (detail.status !== 'running') return detail;
    }
    throw new Error(`run ${runId} still running after ${maxIterations} iterations`);
  }

  it('arms the trigger through the rotate route, shows it once, and disarms on delete', async () => {
    const { asOwner, agent1, agent2 } = await setup();
    const wf = await createChain(asOwner, agent1, agent2);
    expect(wf.webhookEnabled).toBe(false);

    const secret = await armWebhook(asOwner, wf.id);
    expect(secret).toMatch(/^whsec_/);
    // The DTO carries only the boolean, never the secret.
    const read = await asOwner
      .projects({ projectKey: 'MKT' })
      .workflows({ workflowId: wf.id })
      .get();
    expect(read.data!.webhookEnabled).toBe(true);
    expect(JSON.stringify(read.data)).not.toContain(secret);

    // Rotation invalidates the old secret at once.
    const rotated = await armWebhook(asOwner, wf.id);
    expect(rotated).not.toBe(secret);
    expect((await deliver(wf.id, secret, {}, '10.1.0.1')).status).toBe(401);
    expect((await deliver(wf.id, rotated, {}, '10.1.0.2')).status).toBe(201);

    const cleared = await asOwner
      .projects({ projectKey: 'MKT' })
      .workflows({ workflowId: wf.id })
      ['webhook-secret'].delete();
    expect(cleared.status).toBe(204);
    expect((await deliver(wf.id, rotated, {}, '10.1.0.3')).status).toBe(401);
  });

  it('answers 404 to an unknown workflow and 401 to a bad secret', async () => {
    const { asOwner, agent1, agent2 } = await setup();
    const wf = await createChain(asOwner, agent1, agent2);
    const secret = await armWebhook(asOwner, wf.id);
    expect((await deliver(wf.id + 9000, secret, {}, '10.2.0.1')).status).toBe(404);
    expect((await deliver(wf.id, 'whsec_wrong', {}, '10.2.0.2')).status).toBe(401);
    // A workflow never armed answers 401 as well.
    const unarmed = await createChain(asOwner, agent1, agent2);
    expect((await deliver(unarmed.id, secret, {}, '10.2.0.3')).status).toBe(401);
  });

  it('starts a run whose first step input carries the payload, truncated', async () => {
    const { asOwner, agent1, agent2 } = await setup();
    const wf = await createChain(asOwner, agent1, agent2);
    const secret = await armWebhook(asOwner, wf.id);

    const delivered = await deliver(
      wf.id,
      secret,
      { ref: 'refs/heads/main', sha: 'abc' },
      '10.3.0.1',
    );
    expect(delivered.status).toBe(201);
    const { runId } = (await delivered.json()) as { runId: number };
    const detail = await runDetail(asOwner, runId);
    expect(detail.trigger).toBe('webhook');
    expect(detail.steps[0].input).toContain('The webhook that started this run delivered:');
    expect(detail.steps[0].input).toContain('refs/heads/main');

    // A payload past 4,000 characters is cut with an ellipsis.
    const big = await deliver(wf.id, secret, { noise: 'x'.repeat(5000) }, '10.3.0.2');
    expect(big.status).toBe(201);
    const bigRun = (await big.json()) as { runId: number };
    const bigDetail = await runDetail(asOwner, bigRun.runId);
    // The cut keeps 4,000 characters plus the ellipsis: the full noise run
    // never reaches the input.
    expect(bigDetail.steps[0].input).not.toContain('x'.repeat(4100));
    expect(bigDetail.steps[0].input).toContain('xxxx…');
  });

  it('rate-limits deliveries per IP', async () => {
    const { asOwner, agent1, agent2 } = await setup();
    const wf = await createChain(asOwner, agent1, agent2);
    const secret = await armWebhook(asOwner, wf.id);
    let lastStatus = 0;
    for (let i = 0; i < 10; i++) {
      lastStatus = (await deliver(wf.id, secret, { i }, '10.4.0.1')).status;
    }
    expect(lastStatus).toBe(201);
    expect((await deliver(wf.id, secret, {}, '10.4.0.1')).status).toBe(429);
    // Another IP is unaffected.
    expect((await deliver(wf.id, secret, {}, '10.4.0.2')).status).toBe(201);
  });

  it('answers 409 for a disabled workflow', async () => {
    const { asOwner, agent1, agent2 } = await setup();
    const wf = await createChain(asOwner, agent1, agent2);
    const secret = await armWebhook(asOwner, wf.id);
    await asOwner
      .projects({ projectKey: 'MKT' })
      .workflows({ workflowId: wf.id })
      .patch({ enabled: false });
    expect((await deliver(wf.id, secret, {}, '10.5.0.1')).status).toBe(409);
  });

  it('cancel stops the live agent run, records who, and the run reads canceled', async () => {
    const { owner, asOwner, agent1, agent2 } = await setup();
    const wf = await createChain(asOwner, agent1, agent2);
    const started = await asOwner
      .projects({ projectKey: 'MKT' })
      .workflows({ workflowId: wf.id })
      .run.post({});
    const runId = started.data!.runId;

    const canceled = await asOwner['workflow-runs']({ runId }).cancel.post();
    expect(canceled.status).toBe(200);

    // The queued agent run is canceled through the ordinary machinery.
    const queued = await db.select().from(agentRun).where(eq(agentRun.agentId, agent1.id));
    expect(queued).toHaveLength(1);
    expect(queued[0].status).toBe('canceled');
    expect(queued[0].canceledByUserId).toBe(owner.userId);

    // The engine reads the canceled agent run and ends the run as canceled.
    await advanceWorkflowRuns();
    const detail = await runDetail(asOwner, runId);
    expect(detail.status).toBe('canceled');
    expect(detail.canceledBy).toBe(owner.userId);

    // A second cancel is a 409, as on an agent run.
    const again = await asOwner['workflow-runs']({ runId }).cancel.post();
    expect(again.status).toBe(409);
  });

  it('resume requeues a failed run from the failed step and keeps finished outputs', async () => {
    const { asOwner, agent1, agent2 } = await setup();
    const wf = await createChain(asOwner, agent1, agent2);
    const started = await asOwner
      .projects({ projectKey: 'MKT' })
      .workflows({ workflowId: wf.id })
      .run.post({});
    const runId = started.data!.runId;
    // The writer passes, the reviewer's answer carries no verdict: the run fails.
    script = [verdictText('pass'), 'An answer with no verdict at all.'];
    const failed = await driveRun(asOwner, runId);
    expect(failed.status).toBe('failed');
    expect(failed.steps).toHaveLength(2);
    expect(failed.steps[0].state).toBe('done');
    expect(failed.steps[1].state).toBe('failed');

    const resumed = await asOwner['workflow-runs']({ runId }).resume.post();
    expect(resumed.status).toBe(200);
    expect(resumed.data!.status).toBe('running');
    expect(resumed.data!.steps).toHaveLength(3);
    const restart = resumed.data!.steps[2];
    expect(restart.stepName).toBe('Review');
    expect(restart.round).toBe(2);
    expect(restart.state).toBe('running');
    // The input is composed fresh: the finished predecessor's output is fed again.
    expect(restart.input).toContain('The previous step returned:');
    expect(restart.input).toContain('Step answer.');

    script = [verdictText('pass')];
    const done = await driveRun(asOwner, runId);
    expect(done.status).toBe('done');
    // The finished step's row and output are untouched: exactly one Write round.
    const writes = done.steps.filter((s: { stepName: string | null }) => s.stepName === 'Write');
    expect(writes).toHaveLength(1);
    expect(writes[0].output).toContain('verdict');

    // A fully done run has nothing to resume.
    const doneAgain = await asOwner['workflow-runs']({ runId }).resume.post();
    expect(doneAgain.status).toBe(409);
  });

  it('resume of a running run is a 409', async () => {
    const { asOwner, agent1, agent2 } = await setup();
    const wf = await createChain(asOwner, agent1, agent2);
    const started = await asOwner
      .projects({ projectKey: 'MKT' })
      .workflows({ workflowId: wf.id })
      .run.post({});
    const running = await asOwner['workflow-runs']({ runId: started.data!.runId }).resume.post();
    expect(running.status).toBe(409);
  });

  it('resume of a webhook run failed at the first step repeats the payload', async () => {
    const { asOwner, agent1, agent2 } = await setup();
    const wf = await createChain(asOwner, agent1, agent2);
    const secret = await armWebhook(asOwner, wf.id);
    const delivered = await deliver(wf.id, secret, { ticket: 'PLAN-9' }, '10.6.0.1');
    const { runId } = (await delivered.json()) as { runId: number };

    script = ['no verdict here'];
    const failed = await driveRun(asOwner, runId);
    expect(failed.status).toBe('failed');
    expect(failed.steps).toHaveLength(1);

    const resumed = await asOwner['workflow-runs']({ runId }).resume.post();
    expect(resumed.status).toBe(200);
    const restart = resumed.data!.steps[1];
    expect(restart.stepName).toBe('Write');
    expect(restart.round).toBe(2);
    expect(restart.input).toContain('PLAN-9');
  });

  it('emits agent_workflow_run.finished to subscribing webhooks once per run', async () => {
    const { asOwner, agent1, agent2 } = await setup();
    const hook = await asOwner.projects({ projectKey: 'MKT' }).webhooks.post({
      url: 'https://example.com/hook',
      events: ['agent_workflow_run.finished'],
    });
    expect(hook.status).toBe(201);
    const wf = await createChain(asOwner, agent1, agent2);
    const started = await asOwner
      .projects({ projectKey: 'MKT' })
      .workflows({ workflowId: wf.id })
      .run.post({});
    const runId = started.data!.runId;
    script = [verdictText('pass'), verdictText('pass')];
    const done = await driveRun(asOwner, runId);
    expect(done.status).toBe('done');

    const deliveries = (await asOwner.webhooks({ webhookId: hook.data!.id }).deliveries.get()).data!
      .items;
    const events = deliveries.filter((one) => one.eventType === 'agent_workflow_run.finished');
    expect(events).toHaveLength(1);
    expect(events[0].payload).toMatchObject({
      event: 'agent_workflow_run.finished',
      data: { id: runId, workflowId: wf.id, status: 'done', trigger: 'manual' },
    });

    // A further engine tick emits nothing again for the same run.
    await advanceWorkflowRuns();
    const after = (await asOwner.webhooks({ webhookId: hook.data!.id }).deliveries.get()).data!
      .items;
    expect(after.filter((one) => one.eventType === 'agent_workflow_run.finished')).toHaveLength(1);
  });

  it('wires access: a non-member gets 403 on cancel, resume and the secret routes', async () => {
    const owner = await signUpTestUser({ name: 'Owner' });
    const asOwner = authedApi(owner.cookie);
    await createProject(asOwner, { key: 'MKT', name: 'Marketing' });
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
    const created = await asOwner.projects({ projectKey: 'MKT' }).workflows.post({
      name: 'Pipeline',
      steps: [{ agentId: agent.id, name: 'Write' }],
    });
    const workflowId = created.data!.id;
    const started = await asOwner
      .projects({ projectKey: 'MKT' })
      .workflows({ workflowId })
      .run.post({});
    const runId = started.data!.runId;

    const outsider = await signUpTestUser({ name: 'Outsider' });
    const asOutsider = authedApi(outsider.cookie);
    expect((await asOutsider['workflow-runs']({ runId }).cancel.post()).status).toBe(403);
    expect((await asOutsider['workflow-runs']({ runId }).resume.post()).status).toBe(403);
    expect(
      (
        await asOutsider
          .projects({ projectKey: 'MKT' })
          .workflows({ workflowId })
          ['webhook-secret'].post()
      ).status,
    ).toBe(403);
    // The owner reaches them.
    expect((await asOwner['workflow-runs']({ runId }).cancel.post()).status).toBe(200);
  });

  it('exposes the workflow routes as MCP tools', () => {
    const tools = routeTools(app).map((tool) => tool.name);
    for (const name of [
      'list_agent_workflows',
      'create_agent_workflow',
      'get_agent_workflow',
      'run_agent_workflow',
      'list_agent_workflow_runs',
      'get_agent_workflow_run',
      'cancel_agent_workflow_run',
      'resume_agent_workflow_run',
    ]) {
      expect(tools).toContain(name);
    }
    // The public webhook receiver is session-less and never a tool.
    expect(routeTools(app).find((tool) => tool.path.includes('webhooks/workflow'))).toBeUndefined();
  });
});
