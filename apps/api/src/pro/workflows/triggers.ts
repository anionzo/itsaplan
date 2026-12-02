import { db } from '@repo/db';
import { and, asc, eq, lte, sql } from 'drizzle-orm';
import { nextCronRun } from '#modules/agents/schedules/cron';
import { setWebhookEvents } from '#modules/webhooks/service';
import {
  addIssueTriggerHandler,
  installIssueEventListener,
  type IssueTriggerEvent,
} from '../issue-events';
import { workflow, workflowStep } from './tables';
import { insertRun, startAutomaticRun } from './service';

// The automatic triggers of a workflow. Cron: the api's own background loop
// polls due rows — the design doc's choice over a worker-visible poll, so no
// schema coupling to the worker and no new job-settings machinery. Issue
// events: a consumer of the shared listener in ../issue-events.ts, next to the
// one the schedules feature registers.

// One pass over the workflows whose cron is due. The claim and the run insert
// are one transaction: cron_next_run_at is advanced past the tick before the
// run is inserted, conditional on it still being due, so several api replicas
// never fire the same tick twice — a replica that lost the race reads zero
// rows back from its claim update and inserts nothing.
export async function startDueCronWorkflows(now = new Date()): Promise<void> {
  const due = await db
    .select()
    .from(workflow)
    .where(
      and(
        eq(workflow.enabled, true),
        sql`${workflow.cron} is not null`,
        lte(workflow.cronNextRunAt, now),
      ),
    );
  for (const wf of due) {
    try {
      await fireCronWorkflow(wf.id, wf.cron!, now);
    } catch (error) {
      console.error(`[workflows] cron trigger of workflow ${wf.id} failed:`, error);
    }
  }
}

async function fireCronWorkflow(workflowId: number, cron: string, now: Date): Promise<void> {
  const next = nextCronRun(cron, now);
  await db.transaction(async (tx) => {
    const claimed = await tx
      .update(workflow)
      .set({ cronNextRunAt: next })
      .where(
        and(
          eq(workflow.id, workflowId),
          eq(workflow.enabled, true),
          lte(workflow.cronNextRunAt, now),
        ),
      )
      .returning({ id: workflow.id });
    if (claimed.length === 0) return;
    // The claim is consumed even when nothing starts: a workflow without steps
    // is a no-op firing, and the schedule walks on. The row lock the claim
    // update took serializes the sequence number insertRun issues below.
    const [wf] = await tx.select().from(workflow).where(eq(workflow.id, workflowId));
    if (!wf) return;
    const steps = await tx
      .select()
      .from(workflowStep)
      .where(eq(workflowStep.workflowId, wf.id))
      .orderBy(asc(workflowStep.position));
    if (steps.length === 0) return;
    await insertRun(tx, wf, steps, { trigger: 'cron', issueId: null, startedBy: null });
  });
}

// The workflow consumer of the shared issue-event listener: every enabled
// workflow of the project armed for the event's type starts one run per issue,
// with the issue as the run's context. A disabled workflow fires nothing —
// startAutomaticRun checks it again under the row lock, so a flip racing the
// event never fires either way.
async function handleWorkflowIssueEvent(event: IssueTriggerEvent): Promise<void> {
  const rows = await db
    .select({ id: workflow.id })
    .from(workflow)
    .where(
      and(
        eq(workflow.projectId, event.projectId),
        eq(workflow.enabled, true),
        sql`${event.type} = any(${workflow.triggerEvents})`,
      ),
    );
  for (const row of rows) {
    for (const issueId of event.issueIds) {
      try {
        await startAutomaticRun(row.id, 'event', issueId, event.userId);
      } catch (error) {
        console.error(`[workflows] event trigger of workflow ${row.id} failed:`, error);
      }
    }
  }
}

// The outbound finish event, offered to project webhooks next to the core's
// agent_run.finished. The engine sends it through emitExtensionWebhookEvent.
export const WORKFLOW_RUN_FINISHED_EVENT = {
  event: 'agent_workflow_run.finished',
  group: 'agent_workflow_run',
  action: 'update',
  type: 'AgentWorkflowRun',
  example: {
    id: 41,
    workflowId: 3,
    seq: 12,
    status: 'done',
    trigger: 'webhook',
    issueId: null,
    failReason: null,
    canceledBy: null,
    createdAt: '2026-01-15T10:20:11.404Z',
    finishedAt: '2026-01-15T10:24:07.512Z',
  },
} as const;

// Registered once from pro/index.ts, and again by the tests of this build.
// Both registrations are idempotent, so installing never stacks a consumer.
export function installWorkflowTriggers(): void {
  addIssueTriggerHandler(handleWorkflowIssueEvent);
  installIssueEventListener();
  setWebhookEvents([WORKFLOW_RUN_FINISHED_EVENT]);
}
