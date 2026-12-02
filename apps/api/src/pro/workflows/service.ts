import { db, issue } from '@repo/db';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { HttpError, iso } from '#shared/lib';
import { cancelAgentRun } from '#modules/agents/queue/service';
import { generateSecret } from '#modules/webhooks/service';
import { agentWorksInProject } from '#modules/agents/core/service';
import { nextCronRun } from '#modules/agents/schedules/cron';
import { ISSUE_EVENT_TYPES } from '../issue-events';
import { agentSpend } from '../agent-budgets';
import { workflow, workflowRun, workflowRunStep, workflowStep } from './tables';
import { outputWithoutVerdict, startStep } from './engine';

// Data access for agent workflows. A workflow is a project-scoped chain of
// agent steps; a run walks the chain, one ordinary agent_run per step, and the
// engine in ./engine.ts advances it as those runs finish.

type WorkflowRow = typeof workflow.$inferSelect;
type StepRow = typeof workflowStep.$inferSelect;

export interface StepInput {
  id?: number;
  // Null only when the step's agent was deleted: the chain stays editable so it
  // can be repaired, and the engine fails a run reaching the step, naming it.
  agentId: number | null;
  name: string;
  prompt?: string;
  nextStepId?: number | null;
  sendBackStepId?: number | null;
}

function stepDto(row: StepRow) {
  return {
    id: row.id,
    workflowId: row.workflowId,
    agentId: row.agentId,
    name: row.name,
    prompt: row.prompt,
    position: row.position,
    nextStepId: row.nextStepId,
    sendBackStepId: row.sendBackStepId,
  };
}

function workflowDto(row: WorkflowRow, steps: StepRow[]) {
  return {
    id: row.id,
    projectId: row.projectId,
    name: row.name,
    enabled: row.enabled,
    layout: row.layout,
    position: row.position,
    cron: row.cron,
    cronNextRunAt: row.cronNextRunAt ? iso(row.cronNextRunAt) : null,
    triggerEvents: row.triggerEvents,
    // The secret itself is never in a DTO: it is answered once by the rotate
    // route. The boolean says the webhook trigger is armed.
    webhookEnabled: row.webhookSecret != null,
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
    steps: steps.map(stepDto),
  };
}

// Validation of the automatic trigger config, shared by create and update.
// nextCronRun throws the 400 for an invalid cron expression; the events must
// stay inside the set the issue-event listener knows, or the workflow would
// wait for an event that never reaches a handler.
function assertTriggerConfig(cron: string | null | undefined, events: string[] | undefined): void {
  if (cron != null) nextCronRun(cron);
  for (const event of events ?? []) {
    if (!(ISSUE_EVENT_TYPES as readonly string[]).includes(event)) {
      throw new HttpError(400, `Unknown trigger event "${event}"`);
    }
  }
}

async function stepsOfWorkflows(workflowIds: number[]): Promise<StepRow[]> {
  if (workflowIds.length === 0) return [];
  return db
    .select()
    .from(workflowStep)
    .where(inArray(workflowStep.workflowId, workflowIds))
    .orderBy(asc(workflowStep.position));
}

export async function listWorkflows(projectId: number) {
  const rows = await db
    .select()
    .from(workflow)
    .where(eq(workflow.projectId, projectId))
    .orderBy(asc(workflow.position));
  const steps = await stepsOfWorkflows(rows.map((row) => row.id));
  return rows.map((row) =>
    workflowDto(
      row,
      steps.filter((step) => step.workflowId === row.id),
    ),
  );
}

export async function getWorkflow(projectId: number, workflowId: number) {
  const [row] = await db
    .select()
    .from(workflow)
    .where(and(eq(workflow.id, workflowId), eq(workflow.projectId, projectId)));
  if (!row) throw new HttpError(404, 'Workflow not found');
  const steps = await stepsOfWorkflows([row.id]);
  return workflowDto(row, steps);
}

// Every agent the chain names must work in the project: a step may never run an
// agent of another project.
async function assertStepAgents(projectId: number, steps: StepInput[]): Promise<void> {
  for (const step of steps) {
    if (step.agentId == null) continue;
    if (!(await agentWorksInProject(step.agentId, projectId))) {
      throw new HttpError(400, `The agent of step "${step.name}" does not work in this project`);
    }
  }
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

// Writes the chain wholesale in one transaction: entries carrying the id of an
// existing step update it in place (so send-back edges and in-flight run rows
// keep their meaning), the rest are inserted, and steps no entry keeps are
// deleted. Links are wired in a second pass: an explicit nextStepId wins, and
// otherwise a step links to the following array entry, so a linear chain is
// just the array order.
async function replaceSteps(tx: Tx, workflowId: number, steps: StepInput[]): Promise<void> {
  const indexToId: number[] = [];
  for (const [index, step] of steps.entries()) {
    const values = {
      agentId: step.agentId,
      name: step.name,
      prompt: step.prompt ?? '',
      position: (index + 1) * 1000,
    };
    if (step.id != null) {
      const [updated] = await tx
        .update(workflowStep)
        .set(values)
        .where(and(eq(workflowStep.id, step.id), eq(workflowStep.workflowId, workflowId)))
        .returning({ id: workflowStep.id });
      if (!updated) throw new HttpError(400, `Step ${step.id} is not a step of this workflow`);
      indexToId.push(updated.id);
    } else {
      const [inserted] = await tx
        .insert(workflowStep)
        .values({ ...values, workflowId })
        .returning({ id: workflowStep.id });
      indexToId.push(inserted!.id);
    }
  }
  const kept = new Set(indexToId);
  const existing = await tx
    .select({ id: workflowStep.id })
    .from(workflowStep)
    .where(eq(workflowStep.workflowId, workflowId));
  const removed = existing.map((row) => row.id).filter((id) => !kept.has(id));
  if (removed.length > 0) {
    await tx.delete(workflowStep).where(inArray(workflowStep.id, removed));
  }
  for (const [index, step] of steps.entries()) {
    const references: [string, number | null | undefined][] = [
      ['nextStepId', step.nextStepId],
      ['sendBackStepId', step.sendBackStepId],
    ];
    for (const [label, id] of references) {
      if (id != null && !kept.has(id)) {
        throw new HttpError(400, `The ${label} of step "${step.name}" is not a step of this chain`);
      }
    }
    const nextStepId =
      step.nextStepId !== undefined
        ? step.nextStepId
        : index + 1 < steps.length
          ? indexToId[index + 1]
          : null;
    await tx
      .update(workflowStep)
      .set({ nextStepId, sendBackStepId: step.sendBackStepId ?? null })
      .where(eq(workflowStep.id, indexToId[index]!));
  }
}

async function nextPosition(projectId: number): Promise<number> {
  const [row] = await db
    .select({ max: sql<number | null>`max(${workflow.position})` })
    .from(workflow)
    .where(eq(workflow.projectId, projectId));
  return (row?.max ?? 0) + 1000;
}

export async function createWorkflow(
  projectId: number,
  body: {
    name: string;
    enabled?: boolean;
    layout?: unknown;
    cron?: string | null;
    triggerEvents?: string[];
    steps: StepInput[];
  },
  userId: string,
) {
  if (body.steps.length === 0) throw new HttpError(400, 'A workflow needs at least one step');
  assertTriggerConfig(body.cron, body.triggerEvents);
  await assertStepAgents(projectId, body.steps);
  const created = await db.transaction(async (tx) => {
    const [row] = await tx
      .insert(workflow)
      .values({
        projectId,
        name: body.name,
        enabled: body.enabled ?? true,
        layout: (body.layout ?? {}) as Record<string, unknown>,
        position: await nextPosition(projectId),
        cron: body.cron ?? null,
        cronNextRunAt: body.cron != null ? nextCronRun(body.cron) : null,
        triggerEvents: body.triggerEvents ?? [],
        createdBy: userId,
      })
      .returning();
    await replaceSteps(tx, row!.id, body.steps);
    return row!;
  });
  return getWorkflow(projectId, created.id);
}

export async function updateWorkflow(
  projectId: number,
  workflowId: number,
  body: {
    name?: string;
    enabled?: boolean;
    layout?: unknown;
    cron?: string | null;
    triggerEvents?: string[];
    steps?: StepInput[];
  },
) {
  const [existing] = await db
    .select()
    .from(workflow)
    .where(and(eq(workflow.id, workflowId), eq(workflow.projectId, projectId)));
  if (!existing) throw new HttpError(404, 'Workflow not found');
  if (body.steps) {
    if (body.steps.length === 0) throw new HttpError(400, 'A workflow needs at least one step');
    await assertStepAgents(projectId, body.steps);
  }
  assertTriggerConfig(body.cron, body.triggerEvents);
  await db.transaction(async (tx) => {
    const patch: Record<string, unknown> = { updatedAt: new Date() };
    if (body.name !== undefined) patch.name = body.name;
    if (body.enabled !== undefined) patch.enabled = body.enabled;
    if (body.layout !== undefined) patch.layout = body.layout;
    if (body.triggerEvents !== undefined) patch.triggerEvents = body.triggerEvents;
    if (body.cron !== undefined) {
      patch.cron = body.cron;
      patch.cronNextRunAt = body.cron != null ? nextCronRun(body.cron) : null;
    }
    // A re-enabled cron workflow runs next from now, not once per tick it
    // missed while disabled — as a resumed cron schedule does.
    const cronAfter = body.cron !== undefined ? body.cron : existing.cron;
    const enabling = body.enabled === true && !existing.enabled;
    if (enabling && cronAfter != null && patch.cronNextRunAt === undefined) {
      patch.cronNextRunAt = nextCronRun(cronAfter);
    }
    await tx.update(workflow).set(patch).where(eq(workflow.id, workflowId));
    if (body.steps) await replaceSteps(tx, workflowId, body.steps);
  });
  return getWorkflow(projectId, workflowId);
}

export async function deleteWorkflow(projectId: number, workflowId: number): Promise<void> {
  const deleted = await db
    .delete(workflow)
    .where(and(eq(workflow.id, workflowId), eq(workflow.projectId, projectId)))
    .returning({ id: workflow.id });
  if (deleted.length === 0) throw new HttpError(404, 'Workflow not found');
}

// Inserts the run and queues the chain's first step, inside the caller's
// transaction and with the workflow row already locked: the sequence number is
// issued under that lock, the way createIssue issues its numbers under the
// project's. Runs are independent (R1) — nothing here looks at any other run.
// A first step whose agent is gone fails the run in place (R3); the caller
// still gets the run id, and the run reads as failed with the reason.
export async function insertRun(
  tx: Tx,
  wf: WorkflowRow,
  steps: StepRow[],
  fields: {
    trigger: string;
    issueId: number | null;
    startedBy: string | null;
    triggerPayload?: string | null;
  },
): Promise<number> {
  const [{ max }] = await tx
    .select({ max: sql<number | null>`max(${workflowRun.seq})` })
    .from(workflowRun)
    .where(eq(workflowRun.workflowId, wf.id));
  const [run] = await tx
    .insert(workflowRun)
    .values({
      workflowId: wf.id,
      seq: (max ?? 0) + 1,
      status: 'running',
      trigger: fields.trigger,
      issueId: fields.issueId,
      startedBy: fields.startedBy,
      triggerPayload: fields.triggerPayload ?? null,
    })
    .returning();
  await startStep(tx, {
    workflow: wf,
    run: run!,
    step: steps[0]!,
    round: 1,
    triggerPayload: fields.triggerPayload ?? null,
  });
  return run!.id;
}

async function lockedSteps(tx: Tx, workflowId: number): Promise<StepRow[]> {
  return tx
    .select()
    .from(workflowStep)
    .where(eq(workflowStep.workflowId, workflowId))
    .orderBy(asc(workflowStep.position));
}

// Starts a run manually.
export async function startWorkflowRun(
  projectId: number,
  workflowId: number,
  issueId: number | undefined,
  userId: string,
): Promise<{ runId: number }> {
  if (issueId != null) {
    const [row] = await db
      .select({ id: issue.id })
      .from(issue)
      .where(and(eq(issue.id, issueId), eq(issue.projectId, projectId)));
    if (!row) throw new HttpError(400, 'The issue is not in this project');
  }
  return db.transaction(async (tx) => {
    const [wf] = await tx
      .select()
      .from(workflow)
      .where(and(eq(workflow.id, workflowId), eq(workflow.projectId, projectId)))
      .for('update');
    if (!wf) throw new HttpError(404, 'Workflow not found');
    const steps = await lockedSteps(tx, wf.id);
    if (steps.length === 0) throw new HttpError(400, 'The workflow has no steps');
    const runId = await insertRun(tx, wf, steps, {
      trigger: 'manual',
      issueId: issueId ?? null,
      startedBy: userId,
    });
    return { runId };
  });
}

// Starts a run for an automatic trigger — the cron poll or an issue event.
// There is no caller to answer an error to, so the cases a manual start
// refuses are no-ops here: a disabled workflow and one without steps fire
// nothing and answer null. `userId` is the user whose change fired the event,
// or null for the cron; it is kept on the run and the step agent runs as who
// started them.
export async function startAutomaticRun(
  workflowId: number,
  trigger: 'cron' | 'event',
  issueId: number | null,
  userId: string | null,
): Promise<number | null> {
  return db.transaction(async (tx) => {
    const [wf] = await tx.select().from(workflow).where(eq(workflow.id, workflowId)).for('update');
    if (!wf || !wf.enabled) return null;
    const steps = await lockedSteps(tx, wf.id);
    if (steps.length === 0) return null;
    return insertRun(tx, wf, steps, { trigger, issueId, startedBy: userId });
  });
}

export async function listWorkflowRuns(projectId: number, workflowId: number) {
  const [wf] = await db
    .select({ id: workflow.id })
    .from(workflow)
    .where(and(eq(workflow.id, workflowId), eq(workflow.projectId, projectId)));
  if (!wf) throw new HttpError(404, 'Workflow not found');
  const rows = await db
    .select()
    .from(workflowRun)
    .where(eq(workflowRun.workflowId, workflowId))
    .orderBy(desc(workflowRun.seq));
  return rows.map((row) => ({
    id: row.id,
    workflowId: row.workflowId,
    seq: row.seq,
    status: row.status,
    trigger: row.trigger,
    issueId: row.issueId,
    failReason: row.failReason,
    canceledBy: row.canceledBy,
    createdAt: iso(row.createdAt),
    finishedAt: row.finishedAt ? iso(row.finishedAt) : null,
  }));
}

// The project a run belongs to, for the entity guard of the run detail route.
export async function runProjectId(runId: number): Promise<number | null> {
  const [row] = await db
    .select({ projectId: workflow.projectId })
    .from(workflowRun)
    .innerJoin(workflow, eq(workflow.id, workflowRun.workflowId))
    .where(eq(workflowRun.id, runId));
  return row?.projectId ?? null;
}

// The full run view the dock renders: every round of every step with what it
// got and returned, tokens off the agent run, and cost summed from the
// agent_spend ledger — null where no span was metered yet.
export async function getWorkflowRun(runId: number) {
  const [run] = await db.select().from(workflowRun).where(eq(workflowRun.id, runId));
  if (!run) throw new HttpError(404, 'Workflow run not found');
  const steps = await db
    .select({
      wrs: workflowRunStep,
      stepName: workflowStep.name,
      agentId: workflowStep.agentId,
    })
    .from(workflowRunStep)
    .leftJoin(workflowStep, eq(workflowStep.id, workflowRunStep.stepId))
    .where(eq(workflowRunStep.runId, runId))
    .orderBy(asc(workflowRunStep.id));
  const agentRunIds = steps.map((row) => row.wrs.agentRunId).filter((id) => id != null);
  const costs = new Map<number, number>();
  if (agentRunIds.length > 0) {
    const rows = await db
      .select({
        runId: agentSpend.runId,
        cost: sql<string>`sum(${agentSpend.costUsd})`,
      })
      .from(agentSpend)
      .where(inArray(agentSpend.runId, agentRunIds))
      .groupBy(agentSpend.runId);
    for (const row of rows) {
      if (row.runId != null) costs.set(row.runId, Number(row.cost));
    }
  }
  return {
    id: run.id,
    workflowId: run.workflowId,
    seq: run.seq,
    status: run.status,
    trigger: run.trigger,
    issueId: run.issueId,
    failReason: run.failReason,
    canceledBy: run.canceledBy,
    createdAt: iso(run.createdAt),
    finishedAt: run.finishedAt ? iso(run.finishedAt) : null,
    steps: steps.map(({ wrs, stepName, agentId }) => ({
      id: wrs.id,
      stepId: wrs.stepId,
      stepName: stepName ?? null,
      agentId: agentId ?? null,
      agentRunId: wrs.agentRunId,
      round: wrs.round,
      state: wrs.state,
      input: wrs.input,
      output: wrs.output,
      sendbackNotes: wrs.sendbackNotes,
      inputTokens: wrs.inputTokens,
      outputTokens: wrs.outputTokens,
      cost: wrs.agentRunId != null ? (costs.get(wrs.agentRunId) ?? null) : null,
      tookMs: wrs.tookMs,
      startedAt: iso(wrs.startedAt),
    })),
  };
}

// --- M4: webhook secrets, inbound starts, cancel and resume ------------------

// Generates or rotates the secret that arms the inbound webhook trigger. This
// is the only response the secret ever appears in; every other read answers
// the boolean. Rotating invalidates the old URL at once.
export async function rotateWebhookSecret(
  projectId: number,
  workflowId: number,
): Promise<{ secret: string }> {
  const [row] = await db
    .update(workflow)
    .set({ webhookSecret: generateSecret(), updatedAt: new Date() })
    .where(and(eq(workflow.id, workflowId), eq(workflow.projectId, projectId)))
    .returning({ secret: workflow.webhookSecret });
  if (!row) throw new HttpError(404, 'Workflow not found');
  return { secret: row.secret! };
}

// Disarms the webhook trigger: the public route answers 401 from then on.
export async function clearWebhookSecret(projectId: number, workflowId: number): Promise<void> {
  const rows = await db
    .update(workflow)
    .set({ webhookSecret: null, updatedAt: new Date() })
    .where(and(eq(workflow.id, workflowId), eq(workflow.projectId, projectId)))
    .returning({ id: workflow.id });
  if (rows.length === 0) throw new HttpError(404, 'Workflow not found');
}

// Starts a run for the inbound webhook. Like the other automatic triggers a
// disabled workflow fires nothing, but here there is a caller to answer to, so
// the refusal is a 409 rather than the cron's silent no-op.
export async function startWebhookRun(
  workflowId: number,
  triggerPayload: string | null,
): Promise<{ runId: number }> {
  return db.transaction(async (tx) => {
    const [wf] = await tx.select().from(workflow).where(eq(workflow.id, workflowId)).for('update');
    if (!wf) throw new HttpError(404, 'Workflow not found');
    if (!wf.enabled) throw new HttpError(409, 'The workflow is disabled');
    const steps = await lockedSteps(tx, wf.id);
    if (steps.length === 0) throw new HttpError(409, 'The workflow has no steps');
    const runId = await insertRun(tx, wf, steps, {
      trigger: 'webhook',
      issueId: null,
      startedBy: null,
      triggerPayload,
    });
    return { runId };
  });
}

// Cancels a running run: every live agent run of its steps is canceled through
// the ordinary cancellation machinery, and whoever canceled is recorded on the
// run. The engine then reads the canceled agent runs and ends the run as
// canceled — the route itself never writes the terminal state, so one path
// finishes runs whatever way they end.
export async function cancelWorkflowRun(runId: number, userId: string) {
  const [run] = await db.select().from(workflowRun).where(eq(workflowRun.id, runId));
  if (!run) throw new HttpError(404, 'Workflow run not found');
  if (run.status !== 'running') throw new HttpError(409, 'The run already ended');
  const live = await db
    .select({ agentRunId: workflowRunStep.agentRunId })
    .from(workflowRunStep)
    .where(and(eq(workflowRunStep.runId, runId), eq(workflowRunStep.state, 'running')));
  for (const row of live) {
    if (row.agentRunId != null) await cancelAgentRun(row.agentRunId, userId);
  }
  await db.update(workflowRun).set({ canceledBy: userId }).where(eq(workflowRun.id, runId));
  return getWorkflowRun(runId);
}

// Resumes a finished run. Exact semantics: the run must be done, failed or
// canceled. The restart point is the earliest step run (by id) whose state is
// neither done nor back — in practice the step that failed or was canceled.
// That step is requeued as a fresh round with newly composed input: the output
// of its chain predecessor is fed again when the predecessor finished a round,
// and the webhook payload reappears when the restart point is the first step,
// but the send-back notes of an earlier round are not repeated. Finished steps
// keep their rows and outputs untouched. A run with no step runs at all — one
// that failed before its first step was queued — restarts at the first step of
// the chain. A run whose steps all finished has nothing to resume: 409.
export async function resumeWorkflowRun(runId: number) {
  await db.transaction(async (tx) => {
    const [run] = await tx
      .select()
      .from(workflowRun)
      .where(eq(workflowRun.id, runId))
      .for('update');
    if (!run) throw new HttpError(404, 'Workflow run not found');
    if (run.status === 'running') throw new HttpError(409, 'The run has not ended');
    const [wf] = await tx.select().from(workflow).where(eq(workflow.id, run.workflowId));
    if (!wf) throw new HttpError(404, 'Workflow run not found');
    const steps = await lockedSteps(tx, wf.id);
    if (steps.length === 0) throw new HttpError(409, 'The workflow has no steps');
    const rows = await tx
      .select()
      .from(workflowRunStep)
      .where(eq(workflowRunStep.runId, runId))
      .orderBy(asc(workflowRunStep.id));

    let step: StepRow;
    let previousOutput: string | null = null;
    if (rows.length === 0) {
      step = steps[0]!;
    } else {
      // Only the latest round of each step says where the chain broke: earlier
      // rounds keep their terminal state after a resume, so a failed round 1
      // must not requeue a step whose round 2 already passed.
      const latestOfStep = new Map<number, (typeof rows)[number]>();
      for (const row of rows) latestOfStep.set(row.stepId, row);
      const firstUnfinished = [...latestOfStep.values()].find(
        (row) => row.state !== 'done' && row.state !== 'back',
      );
      if (!firstUnfinished) throw new HttpError(409, 'The run has no unfinished step');
      const restartStep = steps.find((one) => one.id === firstUnfinished.stepId);
      if (!restartStep) throw new HttpError(409, 'The step to resume at is no longer in the chain');
      step = restartStep;
      // The chain predecessor is the step linking forward into the restart
      // step. Its output is fed again, as the engine feeds it on a pass.
      const predecessor = steps.find((one) => one.nextStepId === step.id);
      if (predecessor) {
        const finished = rows
          .filter(
            (row) =>
              row.stepId === predecessor.id &&
              (row.state === 'done' || row.state === 'back') &&
              row.output,
          )
          .at(-1);
        if (finished?.output) previousOutput = outputWithoutVerdict(finished.output);
      }
    }
    const [{ count }] = await tx
      .select({ count: sql<number>`count(*)::int` })
      .from(workflowRunStep)
      .where(and(eq(workflowRunStep.runId, runId), eq(workflowRunStep.stepId, step.id)));
    await tx
      .update(workflowRun)
      .set({ status: 'running', finishedAt: null, failReason: null })
      .where(eq(workflowRun.id, runId));
    await startStep(tx, {
      workflow: wf,
      run,
      step,
      round: count + 1,
      previousOutput,
      triggerPayload: step.id === steps[0]!.id ? run.triggerPayload : null,
    });
  });
  return getWorkflowRun(runId);
}
