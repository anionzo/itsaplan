import { db, agentRun, aiAgent, issue, project } from '@repo/db';
import { and, eq, inArray, ne, sql } from 'drizzle-orm';
import { runThreadId } from '#modules/agents/core/runtime/thread-ids';
import { emitExtensionWebhookEvent } from '#modules/webhooks/emit';
import { workflow, workflowRun, workflowRunStep, workflowStep } from './tables';

// The advancement engine. Each tick it reads the workflow step runs whose agent
// run has left 'pending', decides the branch from the agent run's outcome, and
// writes the decision in one transaction per step run, claimed with a
// conditional update so several api replicas never advance the same row twice.
// startBackgroundJobs polls it; tests call advanceWorkflowRuns() directly.

export const ROUND_CAP = 10;

export interface Verdict {
  verdict: 'pass' | 'send_back' | 'fail';
  notes: string;
}

// The output contract: the answer, trailing whitespace stripped, must end with a
// fenced block whose info string is `verdict`. `verdict:` is required,
// `notes:` optional and verbatim to the end of the block.
export function parseVerdict(output: string | null): Verdict | null {
  if (!output) return null;
  const trimmed = output.trimEnd();
  const blocks = [...trimmed.matchAll(/```verdict[^\S\n]*\n([\s\S]*?)```/g)];
  const last = blocks.at(-1);
  // The last verdict block is the verdict, and only while nothing follows it:
  // a block mid-answer is not the end-of-answer contract.
  if (!last || last.index + last[0].length !== trimmed.length) return null;
  const body = last[1];
  const verdictMatch = /^verdict:[ \t]*(pass|send_back|fail)[ \t]*$/m.exec(body);
  if (!verdictMatch) return null;
  const notesMatch = /^notes:[ \t]?/m.exec(body);
  const notes = notesMatch ? body.slice(notesMatch.index + notesMatch[0].length).trimEnd() : '';
  return { verdict: verdictMatch[1] as Verdict['verdict'], notes };
}

// The answer with its trailing verdict block removed: what the next step is
// shown as the previous step's output.
export function outputWithoutVerdict(output: string): string {
  return output
    .trimEnd()
    .replace(/```verdict[^\S\n]*\n[\s\S]*?```\s*$/, '')
    .trimEnd();
}

type WorkflowRow = typeof workflow.$inferSelect;
type RunRow = typeof workflowRun.$inferSelect;
type StepRow = typeof workflowStep.$inferSelect;

interface StepContext {
  workflow: WorkflowRow;
  run: RunRow;
  step: StepRow;
  round: number;
  sendbackNotes?: string | null;
  previousOutput?: string | null;
  // What the inbound webhook delivered, only while the first step of the chain
  // is being started. Later steps and send-back rounds never see it.
  triggerPayload?: string | null;
}

// What the step agent reads: its own prompt, where it sits in the workflow, the
// send-back notes verbatim when this is a new round (R2), the previous step's
// output, the work item the run is about, and the verdict contract it must end
// with. Stored verbatim on the step run row.
export async function composeInput(ctx: StepContext): Promise<string> {
  const parts: string[] = [];
  if (ctx.step.prompt) parts.push(ctx.step.prompt);
  const lines = [
    `You are step "${ctx.step.name}" (round ${ctx.round}) of the workflow "${ctx.workflow.name}".`,
  ];
  if (ctx.round > 1 && ctx.sendbackNotes != null) {
    lines.push('', 'This work was sent back for another round. The reviewer wrote:', '');
    lines.push(ctx.sendbackNotes);
  }
  if (ctx.previousOutput) {
    lines.push('', 'The previous step returned:', '');
    lines.push(ctx.previousOutput);
  }
  if (ctx.triggerPayload) {
    lines.push('', 'The webhook that started this run delivered:', '');
    lines.push(ctx.triggerPayload);
  }
  if (ctx.run.issueId != null) {
    const [row] = await db
      .select({
        title: issue.title,
        identifier: sql<string>`${project.key} || '-' || ${issue.sequenceNumber}`,
      })
      .from(issue)
      .innerJoin(project, eq(project.id, issue.projectId))
      .where(eq(issue.id, ctx.run.issueId));
    if (row) {
      lines.push(
        '',
        `The work item this run is about is ${row.identifier} "${row.title}" (issueId ${ctx.run.issueId}).`,
      );
    }
  }
  parts.push('## Workflow', lines.join('\n'));

  const [sendBack] = ctx.step.sendBackStepId
    ? await db
        .select({ name: workflowStep.name })
        .from(workflowStep)
        .where(eq(workflowStep.id, ctx.step.sendBackStepId))
    : [null];
  const contract = [
    '## Required ending',
    'End your answer with a verdict block in exactly this shape, as the last thing you write:',
    '',
    '```verdict',
    'verdict: pass | send_back | fail',
    'notes: <what the next step or the reviewer needs to know>',
    '```',
    '',
    'pass — the step is complete. send_back — the work needs another round at ' +
      `"${sendBack?.name ?? 'the earlier step'}"; the notes say what to fix. ` +
      'fail — the run stops; the notes say why.',
  ];
  parts.push(contract.join('\n'));
  return parts.join('\n\n');
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

// Starts one round of a step inside the caller's transaction: queues the
// ordinary agent_run the whole claim/retry machinery then drives, and links it
// to a fresh step run row. A step whose agent is gone fails the run instead,
// naming the step (R3) — no agent_run is inserted.
export async function startStep(tx: Tx, ctx: StepContext): Promise<void> {
  const fail = async (reason: string) => {
    await tx
      .update(workflowRun)
      .set({ status: 'failed', failReason: reason, finishedAt: new Date() })
      .where(eq(workflowRun.id, ctx.run.id));
  };
  // The round cap guards every entry into the step, not only send-backs: a chain
  // whose next links loop back re-enters steps on pass verdicts, and an uncapped
  // loop burns money (R4).
  const [{ count }] = await tx
    .select({ count: sql<number>`count(*)::int` })
    .from(workflowRunStep)
    .where(and(eq(workflowRunStep.runId, ctx.run.id), eq(workflowRunStep.stepId, ctx.step.id)));
  if (count >= ROUND_CAP) {
    await fail(
      `Step "${ctx.step.name}" reached the round cap of ${ROUND_CAP} — the run is stopped`,
    );
    return;
  }
  if (ctx.step.agentId == null) {
    await fail(`Step "${ctx.step.name}" has no agent — its agent was deleted`);
    return;
  }
  const [agent] = await tx
    .select({ id: aiAgent.id })
    .from(aiAgent)
    .where(eq(aiAgent.id, ctx.step.agentId));
  if (!agent) {
    await fail(`Step "${ctx.step.name}" has no agent — its agent was deleted`);
    return;
  }
  const input = await composeInput(ctx);
  const [runRow] = await tx
    .insert(agentRun)
    .values({
      agentId: agent.id,
      projectId: ctx.workflow.projectId,
      issueId: ctx.run.issueId,
      trigger: 'event',
      threadId: runThreadId({ agentId: agent.id, issueId: ctx.run.issueId }),
      startedByUserId: ctx.run.startedBy,
      prompt: input,
    })
    .returning({ id: agentRun.id });
  await tx.insert(workflowRunStep).values({
    runId: ctx.run.id,
    stepId: ctx.step.id,
    agentRunId: runRow!.id,
    round: ctx.round,
    state: 'running',
    input,
  });
}

function tookMsOf(ar: {
  finishedAt: Date | null;
  executionStartedAt: Date | null;
  startedAt: Date | null;
  createdAt: Date;
}): number | null {
  const start = ar.executionStartedAt ?? ar.startedAt;
  if (!ar.finishedAt || !start) return null;
  return Math.max(0, ar.finishedAt.getTime() - start.getTime());
}

function invalidVerdictReason(stepName: string): string {
  return `Step "${stepName}" ended without a valid verdict block`;
}

// One pass over every step run whose agent run finished. Each row is advanced
// in its own transaction; a row another replica claimed first is skipped.
export async function advanceWorkflowRuns(): Promise<void> {
  const rows = await db
    .select({
      wrs: workflowRunStep,
      ar: agentRun,
    })
    .from(workflowRunStep)
    .innerJoin(agentRun, eq(agentRun.id, workflowRunStep.agentRunId))
    .where(and(eq(workflowRunStep.state, 'running'), ne(agentRun.status, 'pending')));

  for (const row of rows) {
    try {
      await advanceOne(row.wrs.id, row.ar);
    } catch (error) {
      console.error(`[workflows] advancing step run ${row.wrs.id} failed:`, error);
    }
  }

  // A run whose chain was rewritten mid-run loses its in-flight step run rows to
  // the step_id cascade, so nothing above ever advances it again: fail it instead
  // of leaving it 'running' forever. Normal operation never produces this state —
  // the terminal write and the next step's insert are one transaction.
  const stuck = await db
    .select({ id: workflowRun.id })
    .from(workflowRun)
    .where(
      and(
        eq(workflowRun.status, 'running'),
        sql`not exists (
          select 1 from workflow_run_step
          where workflow_run_step.run_id = workflow_run.id
            and workflow_run_step.state = 'running'
        )`,
      ),
    );
  for (const run of stuck) {
    await db
      .update(workflowRun)
      .set({
        status: 'failed',
        failReason: 'The workflow changed while the run was in flight',
        finishedAt: new Date(),
      })
      .where(and(eq(workflowRun.id, run.id), eq(workflowRun.status, 'running')));
  }

  await emitFinishedRunEvents();
}

type AgentRunRow = typeof agentRun.$inferSelect;

async function advanceOne(wrsId: number, ar: AgentRunRow): Promise<void> {
  await db.transaction(async (tx) => {
    const [wrs] = await tx.select().from(workflowRunStep).where(eq(workflowRunStep.id, wrsId));
    if (!wrs || wrs.state !== 'running') return;
    const [run] = await tx.select().from(workflowRun).where(eq(workflowRun.id, wrs.runId));
    if (!run || run.status !== 'running') return;
    const [wf] = await tx.select().from(workflow).where(eq(workflow.id, run.workflowId));
    if (!wf) return;
    const [step] = await tx.select().from(workflowStep).where(eq(workflowStep.id, wrs.stepId));
    // The step row is gone only when the chain was rewritten mid-run; the run
    // cannot continue honestly, so it fails.
    if (!step) {
      const claimed = await tx
        .update(workflowRunStep)
        .set({ state: 'failed' })
        .where(and(eq(workflowRunStep.id, wrsId), eq(workflowRunStep.state, 'running')))
        .returning({ id: workflowRunStep.id });
      if (claimed.length === 0) return;
      await tx
        .update(workflowRun)
        .set({
          status: 'failed',
          failReason: 'The workflow changed while the run was in flight',
          finishedAt: new Date(),
        })
        .where(eq(workflowRun.id, run.id));
      return;
    }

    // Decide the branch before the claim, so the claim writes the terminal
    // state once and a losing replica writes nothing.
    const verdict = ar.status === 'success' ? parseVerdict(ar.output) : null;
    let claimState: 'done' | 'failed' | 'back';
    if (ar.status === 'success' && verdict?.verdict === 'pass') claimState = 'done';
    else if (ar.status === 'success' && verdict?.verdict === 'send_back' && step.sendBackStepId) {
      claimState = 'back';
    } else claimState = 'failed';

    const stepPatch: Record<string, unknown> = {
      state: claimState,
      output: ar.output,
      inputTokens: ar.inputTokens,
      outputTokens: ar.outputTokens,
      tookMs: tookMsOf(ar),
    };
    if (claimState === 'back') stepPatch.sendbackNotes = verdict?.notes ?? '';
    const claimed = await tx
      .update(workflowRunStep)
      .set(stepPatch)
      .where(and(eq(workflowRunStep.id, wrsId), eq(workflowRunStep.state, 'running')))
      .returning({ id: workflowRunStep.id });
    if (claimed.length === 0) return;

    const failRun = async (reason: string) => {
      await tx
        .update(workflowRun)
        .set({ status: 'failed', failReason: reason, finishedAt: new Date() })
        .where(eq(workflowRun.id, run.id));
    };

    if (ar.status === 'canceled') {
      await tx
        .update(workflowRun)
        .set({ status: 'canceled', finishedAt: new Date() })
        .where(eq(workflowRun.id, run.id));
      return;
    }
    if (ar.status === 'failed') {
      await failRun(ar.lastError ?? `Step "${step.name}" failed`);
      return;
    }
    if (!verdict) {
      await failRun(invalidVerdictReason(step.name));
      return;
    }
    if (verdict.verdict === 'fail') {
      await failRun(verdict.notes || `Step "${step.name}" ended with a fail verdict`);
      return;
    }
    if (verdict.verdict === 'send_back') {
      if (!step.sendBackStepId) {
        await failRun(invalidVerdictReason(step.name));
        return;
      }
      const [target] = await tx
        .select()
        .from(workflowStep)
        .where(eq(workflowStep.id, step.sendBackStepId));
      if (!target) {
        await failRun(`Step "${step.name}" sends work back to a step that no longer exists`);
        return;
      }
      const [{ count }] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(workflowRunStep)
        .where(and(eq(workflowRunStep.runId, run.id), eq(workflowRunStep.stepId, target.id)));
      if (count >= ROUND_CAP) {
        await failRun(
          `Step "${target.name}" reached the round cap of ${ROUND_CAP} — the run is stopped`,
        );
        return;
      }
      await startStep(tx, {
        workflow: wf,
        run,
        step: target,
        round: count + 1,
        sendbackNotes: verdict.notes,
      });
      return;
    }
    // pass: the chain advances, or the run ends.
    if (!step.nextStepId) {
      await tx
        .update(workflowRun)
        .set({ status: 'done', finishedAt: new Date() })
        .where(eq(workflowRun.id, run.id));
      return;
    }
    const [next] = await tx.select().from(workflowStep).where(eq(workflowStep.id, step.nextStepId));
    if (!next) {
      await failRun(`The step after "${step.name}" no longer exists`);
      return;
    }
    await startStep(tx, {
      workflow: wf,
      run,
      step: next,
      round: 1,
      previousOutput: ar.output ? outputWithoutVerdict(ar.output) : null,
    });
  });
}

// Sends agent_workflow_run.finished for every finished run not emitted yet.
// finish_notified is the watermark: the claim update and the terminal write
// are separate transactions, so a crash between the two is retried on the
// next tick, and a crash after the claim but before the send loses the event —
// the same durability the core's own webhook emissions have. One emit call per
// project with one payload per run.
export async function emitFinishedRunEvents(): Promise<void> {
  const claimed = await db
    .update(workflowRun)
    .set({ finishNotified: true })
    .where(and(ne(workflowRun.status, 'running'), eq(workflowRun.finishNotified, false)))
    .returning();
  if (claimed.length === 0) return;
  const wfs = await db
    .select({ id: workflow.id, projectId: workflow.projectId })
    .from(workflow)
    .where(inArray(workflow.id, [...new Set(claimed.map((row) => row.workflowId))]));
  const projectOf = new Map(wfs.map((row) => [row.id, row.projectId]));
  const byProject = new Map<number, typeof claimed>();
  for (const row of claimed) {
    const projectId = projectOf.get(row.workflowId);
    if (projectId == null) continue;
    const group = byProject.get(projectId) ?? [];
    group.push(row);
    byProject.set(projectId, group);
  }
  for (const [projectId, runs] of byProject) {
    try {
      await emitExtensionWebhookEvent(
        projectId,
        'agent_workflow_run.finished',
        async () => runs.map(runEventPayload),
        null,
      );
    } catch (error) {
      console.error(`[workflows] finish event of project ${projectId} failed:`, error);
    }
  }
}

function runEventPayload(run: RunRow) {
  return {
    id: run.id,
    workflowId: run.workflowId,
    seq: run.seq,
    status: run.status,
    trigger: run.trigger,
    issueId: run.issueId,
    failReason: run.failReason,
    canceledBy: run.canceledBy,
    createdAt: run.createdAt.toISOString(),
    finishedAt: run.finishedAt?.toISOString() ?? null,
  };
}
