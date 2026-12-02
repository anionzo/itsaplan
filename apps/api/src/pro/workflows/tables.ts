import {
  pgTable,
  serial,
  integer,
  text,
  boolean,
  jsonb,
  timestamp,
  doublePrecision,
  bigint,
} from 'drizzle-orm/pg-core';

// The workflow tables, declared here the way the forms module declares its own:
// the SQL is hand-written in pro-migrations/0006_workflow.sql, so these objects
// exist only for queries, not for drizzle-kit generation.
export const workflow = pgTable('workflow', {
  id: serial('id').primaryKey(),
  projectId: integer('project_id').notNull(),
  name: text('name').notNull(),
  enabled: boolean('enabled').notNull().default(true),
  layout: jsonb('layout').notNull().default({}),
  position: doublePrecision('position').notNull(),
  // The M2 automatic triggers: a five-field cron in UTC with its next due time
  // (the cron poll's claim), and the issue events that arm the workflow.
  cron: text('cron'),
  cronNextRunAt: timestamp('cron_next_run_at', { withTimezone: true }),
  triggerEvents: text('trigger_events').array().notNull(),
  // Null while the inbound webhook trigger is unarmed. Generated and rotated
  // only through the authenticated route, shown in that response alone.
  webhookSecret: text('webhook_secret'),
  createdBy: text('created_by'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const workflowStep = pgTable('workflow_step', {
  id: serial('id').primaryKey(),
  workflowId: integer('workflow_id').notNull(),
  // Nullable: the FK is ON DELETE SET NULL so a deleted agent leaves the chain in
  // place and the engine can fail the run naming the step (R3).
  agentId: integer('agent_id'),
  name: text('name').notNull(),
  prompt: text('prompt').notNull().default(''),
  position: doublePrecision('position').notNull(),
  nextStepId: integer('next_step_id'),
  sendBackStepId: integer('send_back_step_id'),
});

export const workflowRun = pgTable('workflow_run', {
  id: serial('id').primaryKey(),
  workflowId: integer('workflow_id').notNull(),
  seq: integer('seq').notNull(),
  status: text('status').notNull().default('running'),
  trigger: text('trigger').notNull().default('manual'),
  issueId: integer('issue_id'),
  startedBy: text('started_by'),
  failReason: text('fail_reason'),
  // What the inbound webhook delivered, so a resume at the first step composes
  // the same input again. Null for every other trigger.
  triggerPayload: text('trigger_payload'),
  canceledBy: text('canceled_by'),
  // The watermark of the finish-event emission: the engine tick claims the
  // finished rows where this is false and sends agent_workflow_run.finished.
  finishNotified: boolean('finish_notified').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  finishedAt: timestamp('finished_at', { withTimezone: true }),
});

export const workflowRunStep = pgTable('workflow_run_step', {
  id: serial('id').primaryKey(),
  runId: integer('run_id').notNull(),
  stepId: integer('step_id').notNull(),
  agentRunId: integer('agent_run_id'),
  round: integer('round').notNull().default(1),
  state: text('state').notNull().default('running'),
  input: text('input').notNull().default(''),
  output: text('output'),
  sendbackNotes: text('sendback_notes'),
  inputTokens: bigint('input_tokens', { mode: 'number' }),
  outputTokens: bigint('output_tokens', { mode: 'number' }),
  startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
  tookMs: integer('took_ms'),
});
