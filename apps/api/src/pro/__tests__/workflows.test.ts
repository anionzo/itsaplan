import { describe, it, expect, beforeEach, afterEach } from 'bun:test';
import { db, agentRun } from '@repo/db';
import { eq } from 'drizzle-orm';
import { authedApi, createProject, type Api } from '#tests/helpers/app';
import { signUpTestUser } from '#tests/helpers/auth';
import { resetDb } from '#tests/helpers/db';
import { createAgent } from '#tests/helpers/agents';
import { createCredential } from '#tests/helpers/integrations';
import { processAgentRuns } from '#modules/agents/core/run-poller';
import { getMastra } from '#modules/agents/core/runtime/observability';
import { advanceWorkflowRuns } from '../workflows/engine';
import { workflowRunStep } from '../workflows/tables';

// The routes answer t.Any(), so Treaty hands the data back untyped; these are
// the shapes the tests assert on.
interface StepDetail {
  stepName: string | null;
  round: number;
  state: string;
  input: string;
  sendbackNotes: string | null;
}

interface StepDto {
  id: number;
  agentId: number | null;
  name: string;
  prompt: string;
}

// End-to-end tests of agent workflows against a fake OpenAI-compatible model.
// The model is scripted: every call answers the next text of `script`, and the
// answer's trailing verdict block is what the engine parses, exactly as a real
// model's would be.
let script: string[] = [];

function answerText(): string {
  const text = script.length > 0 ? script.shift()! : 'Done.\n\n```verdict\nverdict: pass\n```';
  return text;
}

function verdictText(verdict: string, notes?: string): string {
  const lines = [`verdict: ${verdict}`];
  if (notes != null) lines.push(`notes: ${notes}`);
  return `Step answer.\n\n\`\`\`verdict\n${lines.join('\n')}\n\`\`\``;
}

function reply(stream: boolean): Response {
  const text = answerText();
  if (!stream) {
    return Response.json({
      id: 'x',
      object: 'chat.completion',
      created: 0,
      model: 'm',
      choices: [
        {
          index: 0,
          finish_reason: 'stop',
          message: { role: 'assistant', content: text },
        },
      ],
      usage: { prompt_tokens: 3, completion_tokens: 2, total_tokens: 5 },
    });
  }
  const chunk = (choice: object, extra: object = {}) =>
    `data: ${JSON.stringify({ id: 'x', object: 'chat.completion.chunk', created: 0, model: 'm', choices: [{ index: 0, ...choice }], ...extra })}\n\n`;
  const body =
    chunk({ delta: { role: 'assistant', content: text } }) +
    chunk(
      { delta: {}, finish_reason: 'stop' },
      { usage: { prompt_tokens: 3, completion_tokens: 2, total_tokens: 5 } },
    );
  return new Response(`${body}data: [DONE]\n\n`, {
    headers: { 'content-type': 'text/event-stream' },
  });
}

describe('agent workflows', () => {
  let endpoint: ReturnType<typeof Bun.serve>;

  beforeEach(async () => {
    await resetDb();
    script = [];
    endpoint = Bun.serve({
      port: 0,
      fetch: async (req) => reply(Boolean(((await req.json()) as { stream?: boolean }).stream)),
    });
  });

  afterEach(async () => {
    await endpoint.stop(true);
    await getMastra().observability.flush();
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
    const projects = await asOwner.projects.get();
    const projectId = projects.data!.find((p) => p.key === 'MKT')!.id;
    return { owner, asOwner, agent1, agent2, projectId };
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

  async function startRun(asOwner: Api, workflowId: number): Promise<number> {
    const started = await asOwner
      .projects({ projectKey: 'MKT' })
      .workflows({ workflowId })
      .run.post({});
    expect(started.status).toBe(201);
    return started.data!.runId;
  }

  async function runDetail(asOwner: Api, runId: number) {
    const detail = await asOwner['workflow-runs']({ runId }).get();
    expect(detail.status).toBe(200);
    return detail.data!;
  }

  // Alternates the queue drain and the advancement engine, the way the two
  // background loops do in production, until the run leaves 'running'.
  async function driveRun(asOwner: Api, runId: number, maxIterations = 80) {
    for (let i = 0; i < maxIterations; i++) {
      await processAgentRuns();
      await advanceWorkflowRuns();
      const detail = await runDetail(asOwner, runId);
      if (detail.status !== 'running') return detail;
    }
    throw new Error(`run ${runId} still running after ${maxIterations} iterations`);
  }

  it('creates, reads, updates and deletes a workflow', async () => {
    const { asOwner, agent1, agent2 } = await setup();
    const created = await createChain(asOwner, agent1, agent2);
    expect(created.steps).toHaveLength(2);
    // The chain links linearly in array order.
    expect(created.steps[0].nextStepId).toBe(created.steps[1].id);
    expect(created.steps[1].nextStepId).toBeNull();

    const list = await asOwner.projects({ projectKey: 'MKT' }).workflows.get();
    expect(list.data).toHaveLength(1);

    const patched = await asOwner
      .projects({ projectKey: 'MKT' })
      .workflows({ workflowId: created.id })
      .patch({ name: 'Renamed' });
    expect(patched.data!.name).toBe('Renamed');

    const deleted = await asOwner
      .projects({ projectKey: 'MKT' })
      .workflows({ workflowId: created.id })
      .delete();
    expect(deleted.status).toBe(204);
    expect((await asOwner.projects({ projectKey: 'MKT' }).workflows.get()).data).toHaveLength(0);
  });

  it('refuses a step whose agent does not work in the project', async () => {
    const { asOwner, agent1 } = await setup();
    const created = await asOwner.projects({ projectKey: 'MKT' }).workflows.post({
      name: 'Bad',
      steps: [
        { agentId: agent1.id, name: 'Fine' },
        { agentId: agent1.id + 9000, name: 'Ghost' },
      ],
    });
    expect(created.status).toBe(400);
  });

  it('runs a two-step chain end to end', async () => {
    const { asOwner, agent1, agent2 } = await setup();
    const wf = await createChain(asOwner, agent1, agent2);
    const runId = await startRun(asOwner, wf.id);

    // The first agent run is queued through the ordinary queue with trigger 'event'.
    const queued = await db.select().from(agentRun).where(eq(agentRun.agentId, agent1.id));
    expect(queued).toHaveLength(1);
    expect(queued[0].trigger).toBe('event');

    script = [verdictText('pass'), verdictText('pass')];
    const detail = await driveRun(asOwner, runId);
    expect(detail.status).toBe('done');
    expect(detail.steps).toHaveLength(2);
    for (const step of detail.steps) {
      expect(step.state).toBe('done');
      expect(step.output).toContain('verdict');
      expect(step.inputTokens).toBeGreaterThan(0);
      expect(step.outputTokens).toBeGreaterThan(0);
      expect(step.tookMs).not.toBeNull();
      // No span is metered in tests, so the cost reads as null.
      expect(step.cost).toBeNull();
    }
    // The second step's input carries the first step's output, verdict block stripped.
    const second = (detail.steps as StepDetail[]).find((s) => s.stepName === 'Review')!;
    expect(second.input).toContain('The previous step returned:');
    expect(second.input).toContain('Step answer.');
    expect(second.input).not.toContain('```verdict\nverdict: pass\n```');
    // The contract instructions are part of every input.
    expect(second.input).toContain('## Required ending');
    expect(second.input).toContain('round 1');
  });

  it('sends work back for another round with the notes verbatim', async () => {
    const { asOwner, agent1, agent2 } = await setup();
    const wf = await createChain(asOwner, agent1, agent2);
    // Wire the send-back edge: the reviewer sends work back to the writer.
    await asOwner
      .projects({ projectKey: 'MKT' })
      .workflows({ workflowId: wf.id })
      .patch({
        steps: (wf.steps as StepDto[]).map((step) => ({
          id: step.id,
          agentId: step.agentId!,
          name: step.name,
          prompt: step.prompt,
          sendBackStepId: step.name === 'Review' ? wf.steps[0].id : null,
        })),
      });
    const runId = await startRun(asOwner, wf.id);
    script = [
      verdictText('pass'),
      verdictText('send_back', 'fix the tone'),
      verdictText('pass'),
      verdictText('pass'),
    ];
    const detail = await driveRun(asOwner, runId);
    expect(detail.status).toBe('done');

    const writeRounds = (detail.steps as StepDetail[]).filter((s) => s.stepName === 'Write');
    expect(writeRounds).toHaveLength(2);
    const round2 = writeRounds.find((s) => s.round === 2)!;
    expect(round2.input).toContain('fix the tone');
    expect(round2.input).toContain('sent back for another round');

    const reviewRound1 = (detail.steps as StepDetail[]).find(
      (s) => s.stepName === 'Review' && s.round === 1,
    )!;
    expect(reviewRound1.state).toBe('back');
    expect(reviewRound1.sendbackNotes).toBe('fix the tone');
  });

  it('fails the run when the answer has no valid verdict block', async () => {
    const { asOwner, agent1, agent2 } = await setup();
    const wf = await createChain(asOwner, agent1, agent2);
    const runId = await startRun(asOwner, wf.id);
    script = ['An answer with no verdict at all.'];
    const detail = await driveRun(asOwner, runId);
    expect(detail.status).toBe('failed');
    expect(detail.failReason).toBe('Step "Write" ended without a valid verdict block');
    expect(detail.steps[0].state).toBe('failed');
  });

  it('fails the run on a fail verdict with the notes as reason', async () => {
    const { asOwner, agent1, agent2 } = await setup();
    const wf = await createChain(asOwner, agent1, agent2);
    const runId = await startRun(asOwner, wf.id);
    script = [verdictText('fail', 'the topic is out of scope')];
    const detail = await driveRun(asOwner, runId);
    expect(detail.status).toBe('failed');
    expect(detail.failReason).toBe('the topic is out of scope');
  });

  it('stops at the round cap of 10', async () => {
    const { asOwner, agent1, agent2 } = await setup();
    const wf = await createChain(asOwner, agent1, agent2);
    await asOwner
      .projects({ projectKey: 'MKT' })
      .workflows({ workflowId: wf.id })
      .patch({
        steps: (wf.steps as StepDto[]).map((step) => ({
          id: step.id,
          agentId: step.agentId!,
          name: step.name,
          prompt: step.prompt,
          sendBackStepId: step.name === 'Review' ? wf.steps[0].id : null,
        })),
      });
    const runId = await startRun(asOwner, wf.id);
    // The writer always passes and the reviewer always sends back: the loop is
    // endless but for the cap. Calls alternate pass / send_back.
    script = Array.from({ length: 40 }, (_, i) =>
      i % 2 === 0 ? verdictText('pass') : verdictText('send_back', 'again'),
    );
    const detail = await driveRun(asOwner, runId, 120);
    expect(detail.status).toBe('failed');
    expect(detail.failReason).toContain('round cap');
    const writeRounds = (detail.steps as StepDetail[]).filter((s) => s.stepName === 'Write');
    expect(writeRounds.length).toBeLessThanOrEqual(10);
  });

  it('stops a forward-cycle chain at the round cap', async () => {
    const { asOwner, agent1, agent2 } = await setup();
    const wf = await createChain(asOwner, agent1, agent2);
    // Review links forward back to Write: every verdict is pass, so only the
    // round cap can stop the cycle.
    await asOwner
      .projects({ projectKey: 'MKT' })
      .workflows({ workflowId: wf.id })
      .patch({
        steps: (wf.steps as StepDto[]).map((step) => ({
          id: step.id,
          agentId: step.agentId!,
          name: step.name,
          prompt: step.prompt,
          nextStepId: step.name === 'Review' ? wf.steps[0].id : undefined,
        })),
      });
    const runId = await startRun(asOwner, wf.id);
    script = Array.from({ length: 60 }, () => verdictText('pass'));
    const detail = await driveRun(asOwner, runId, 120);
    expect(detail.status).toBe('failed');
    expect(detail.failReason).toContain('round cap');
    const writeRounds = (detail.steps as StepDetail[]).filter((s) => s.stepName === 'Write');
    expect(writeRounds.length).toBeLessThanOrEqual(10);
  });

  it('fails a run whose chain was rewritten mid-run instead of leaving it running', async () => {
    const { asOwner, agent1, agent2 } = await setup();
    const wf = await createChain(asOwner, agent1, agent2);
    const runId = await startRun(asOwner, wf.id);
    // Replace the chain wholesale: the original step rows go, and their in-flight
    // step run rows cascade away with them.
    const rewritten = await asOwner
      .projects({ projectKey: 'MKT' })
      .workflows({ workflowId: wf.id })
      .patch({
        steps: [{ agentId: agent1.id, name: 'Only step', prompt: 'New chain.' }],
      });
    expect(rewritten.status).toBe(200);
    script = [verdictText('pass')];
    const detail = await driveRun(asOwner, runId);
    expect(detail.status).toBe('failed');
    expect(detail.failReason).toContain('changed while the run was in flight');
  });

  it('fails the run naming the step when its agent is deleted mid-run', async () => {
    const { asOwner, agent1, agent2 } = await setup();
    const wf = await createChain(asOwner, agent1, agent2);
    const runId = await startRun(asOwner, wf.id);
    const projects = await asOwner.projects.get();
    const teamId = projects.data!.find((p) => p.key === 'MKT')!.teamId;
    const deleted = await asOwner.teams({ teamId })['ai-agents']({ agentId: agent2.id }).delete();
    expect(deleted.status).toBe(204);
    script = [verdictText('pass')];
    const detail = await driveRun(asOwner, runId);
    expect(detail.status).toBe('failed');
    expect(detail.failReason).toContain('Review');
    // No agent run was ever queued for the dead step.
    const runs = await db.select().from(agentRun).where(eq(agentRun.agentId, agent2.id));
    expect(runs).toHaveLength(0);
  });

  it('keeps two concurrent runs independent', async () => {
    const { asOwner, agent1, agent2 } = await setup();
    const wf = await createChain(asOwner, agent1, agent2);
    const runId1 = await startRun(asOwner, wf.id);
    const runId2 = await startRun(asOwner, wf.id);
    expect(runId1).not.toBe(runId2);
    const [d1, d2] = await Promise.all([driveRun(asOwner, runId1), driveRun(asOwner, runId2)]);
    expect(d1.status).toBe('done');
    expect(d2.status).toBe('done');
    const runs = await asOwner
      .projects({ projectKey: 'MKT' })
      .workflows({ workflowId: wf.id })
      .runs.get();
    expect(runs.data).toHaveLength(2);
    expect(runs.data![0].seq).toBeGreaterThan(runs.data![1].seq);
  });

  it('advances a finished step exactly once under concurrent advancement', async () => {
    const { asOwner, agent1, agent2 } = await setup();
    const wf = await createChain(asOwner, agent1, agent2);
    const runId = await startRun(asOwner, wf.id);
    // Finish the first step's agent run, then race two advancement passes.
    await processAgentRuns();
    await Promise.all([advanceWorkflowRuns(), advanceWorkflowRuns()]);
    const rows = await db.select().from(workflowRunStep).where(eq(workflowRunStep.runId, runId));
    // Exactly one row per advanced step: the first done, the second started once.
    expect(rows).toHaveLength(2);
    expect(rows.filter((row) => row.state === 'done')).toHaveLength(1);
    expect(rows.filter((row) => row.state === 'running')).toHaveLength(1);
  });

  it('wires access: the owner reaches the routes, a non-member gets 403', async () => {
    const god = await signUpTestUser({ name: 'God' });
    void god;
    const owner = await signUpTestUser({ name: 'Owner' });
    const asOwner = authedApi(owner.cookie);
    await createProject(asOwner, { key: 'MKT', name: 'Marketing' });
    const outsider = await signUpTestUser({ name: 'Outsider' });
    const asOutsider = authedApi(outsider.cookie);

    const mine = await asOwner.projects({ projectKey: 'MKT' }).workflows.get();
    expect(mine.status).toBe(200);
    const theirs = await asOutsider.projects({ projectKey: 'MKT' }).workflows.get();
    expect(theirs.status).toBe(403);
  });

  it('moves the workflows revision scope on writes', async () => {
    const { asOwner, agent1, agent2, projectId } = await setup();
    const scope = `agentWorkflows:${projectId}`;
    const before = await asOwner.sync.rev.get({ query: { scopes: scope } });
    expect(before.status).toBe(200);
    await createChain(asOwner, agent1, agent2);
    const after = await asOwner.sync.rev.get({ query: { scopes: scope } });
    expect(after.data!.revs[Object.keys(after.data!.revs)[0]]).not.toBe(
      before.data!.revs[Object.keys(before.data!.revs)[0]],
    );
  });
});
