import { Elysia, t } from 'elysia';
import { db, team, project, modelPrice, agentRun, user, teamWorkspaceId } from '@repo/db';
import { and, eq, gte, sql, inArray } from 'drizzle-orm';
import { pgTable, serial, integer, text, timestamp, numeric, bigint } from 'drizzle-orm/pg-core';
import { HttpError, num } from '#shared/lib';
import { authContext } from '#shared/auth-context';
import { guards } from '#shared/guards';
import { noContent } from '#shared/http';
import { errors } from '#shared/responses';
import { workspaceParams } from '#modules/workspaces/model';
import { workspacePeople } from '#modules/workspaces/service';
import { addRunRefusal, type InternalWork } from '#modules/agents/core/run-refusal';
import { estimateCost, priceKey, type OwnPrices } from '#modules/agents/core/runtime/model-pricing';
import { spansTableExists } from '#modules/agents/core/runtime/store';

// Budgets a workspace sets on what its internal agents may spend, in dollars per UTC
// calendar day, week (from Monday) or month, over one of four scopes: the whole
// workspace, one team, one project or one person. A piece of work may start only while
// every budget covering it has headroom; the durable `agent_spend` ledger the budgets
// read is written from the traces of finished runs, since the traces themselves are
// deleted past their retention. An external agent works on its operator's machine and
// writes no traces, so budgets cover internal agents only.
export const agentBudget = pgTable('agent_budget', {
  id: serial('id').primaryKey(),
  workspaceId: integer('workspace_id').notNull(),
  scopeType: text('scope_type').notNull(),
  scopeId: text('scope_id'),
  period: text('period').notNull(),
  capUsd: numeric('cap_usd', { precision: 12, scale: 4 }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const agentSpend = pgTable('agent_spend', {
  id: serial('id').primaryKey(),
  workspaceId: integer('workspace_id').notNull(),
  teamId: integer('team_id').notNull(),
  projectId: integer('project_id').notNull(),
  agentId: integer('agent_id').notNull(),
  userId: text('user_id'),
  trigger: text('trigger'),
  runId: integer('run_id'),
  traceId: text('trace_id').notNull(),
  inputTokens: bigint('input_tokens', { mode: 'number' }).notNull().default(0),
  outputTokens: bigint('output_tokens', { mode: 'number' }).notNull().default(0),
  costUsd: numeric('cost_usd', { precision: 12, scale: 6 }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
});

type ScopeType = 'workspace' | 'team' | 'project' | 'person';
type Period = 'day' | 'week' | 'month';

// The start of the UTC calendar period `now` falls in; the week starts on Monday.
export function periodStart(period: Period, now = new Date()): Date {
  const y = now.getUTCFullYear();
  const m = now.getUTCMonth();
  const d = now.getUTCDate();
  if (period === 'day') return new Date(Date.UTC(y, m, d));
  if (period === 'month') return new Date(Date.UTC(y, m, 1));
  const today = new Date(Date.UTC(y, m, d));
  const sinceMonday = (today.getUTCDay() + 6) % 7;
  return new Date(today.getTime() - sinceMonday * 24 * 60 * 60 * 1000);
}

// The traces of finished work not yet in the ledger, folded into one row each. A root
// span is a run or a chat answer: its metadata carries the team, agent and project,
// plus the run id of a queued run or the user id of a chat. Only spans ended a few
// seconds ago are taken, so the model spans of the trace have been flushed alongside.
// Idempotent through the trace id, so a sync overlapping itself or a restart loses
// nothing.
const SYNC_MARGIN_MS = 15_000;

export async function syncAgentSpend(limit = 200): Promise<number> {
  if (!(await spansTableExists())) return 0;
  const rows = (await db.execute(sql`
    SELECT r."traceId" AS trace_id, r.metadata AS metadata, r."endedAtZ" AS ended_at
      FROM mastra_ai_spans r
     WHERE r."parentSpanId" IS NULL
       AND r."endedAtZ" IS NOT NULL
       AND r."endedAtZ" < now() - interval '${sql.raw(String(SYNC_MARGIN_MS))} milliseconds'
       AND r.metadata->>'teamId' ~ '^[0-9]+$'
       AND NOT EXISTS (SELECT 1 FROM agent_spend sp WHERE sp.trace_id = r."traceId")
     ORDER BY r."endedAtZ"
     LIMIT ${limit}
  `)) as unknown as { trace_id: string; metadata: Record<string, unknown>; ended_at: string }[];
  let written = 0;
  for (const row of rows) {
    try {
      if (await syncOne(row)) written++;
    } catch (error) {
      // A trace whose team or run is gone since must not hold the rest of the ledger
      // back: it is skipped and retried until the retention deletes it.
      console.warn(
        'agent spend sync skipped a trace:',
        error instanceof Error ? error.message : error,
      );
    }
  }
  return written;
}

async function syncOne(row: {
  trace_id: string;
  metadata: Record<string, unknown>;
  ended_at: string;
}): Promise<boolean> {
  const meta = row.metadata;
  const teamId = Number(meta.teamId);
  const projectId = Number(meta.projectId);
  const agentId = Number(meta.agentId);
  if (!teamId || !projectId || !agentId) return false;
  const calls = (await db.execute(sql`
    SELECT s.attributes->>'provider' AS provider,
           s.attributes->>'model' AS model,
           count(*)::int AS calls,
           coalesce(sum((s.attributes->'usage'->>'inputTokens')::bigint), 0) AS input_tokens,
           coalesce(sum((s.attributes->'usage'->>'outputTokens')::bigint), 0) AS output_tokens,
           coalesce(sum((s.attributes->'usage'->'inputDetails'->>'cacheRead')::bigint), 0) AS cache_read,
           coalesce(sum((s.attributes->'usage'->'inputDetails'->>'cacheWrite')::bigint), 0) AS cache_write
      FROM mastra_ai_spans s
     WHERE s."traceId" = ${row.trace_id}
       AND s."spanType" = 'model_inference'
     GROUP BY 1, 2
  `)) as unknown as {
    provider: string;
    model: string;
    calls: number;
    input_tokens: string;
    output_tokens: string;
    cache_read: string;
    cache_write: string;
  }[];

  const workspaceId = await teamWorkspaceId(teamId, db);
  const own = await workspacePrices(workspaceId);
  let cost = 0;
  let inputTokens = 0;
  let outputTokens = 0;
  for (const call of calls) {
    const usage = {
      inputTokens: Number(call.input_tokens),
      outputTokens: Number(call.output_tokens),
      cacheReadTokens: Number(call.cache_read),
      cacheWriteTokens: Number(call.cache_write),
    };
    inputTokens += usage.inputTokens;
    outputTokens += usage.outputTokens;
    // A model no price table knows contributes its tokens at no cost, as the dashboard
    // shows it without a figure.
    cost += estimateCost(call.provider ?? '', call.model ?? '', usage, call.calls, own) ?? 0;
  }

  // The person a queued run is for is read from the run row, which keeps it; a chat
  // answer names its member in the trace metadata.
  let userId: string | null = typeof meta.userId === 'string' ? meta.userId : null;
  const runId = typeof meta.runId === 'number' ? meta.runId : null;
  if (runId != null) {
    const runs = await db
      .select({ requestedByUserId: agentRun.requestedByUserId })
      .from(agentRun)
      .where(eq(agentRun.id, runId));
    userId = runs[0]?.requestedByUserId ?? null;
  }

  const inserted = await db
    .insert(agentSpend)
    .values({
      workspaceId,
      teamId,
      projectId,
      agentId,
      userId,
      trigger: typeof meta.trigger === 'string' ? meta.trigger : null,
      runId,
      traceId: row.trace_id,
      inputTokens,
      outputTokens,
      costUsd: cost.toFixed(6),
      createdAt: new Date(row.ended_at),
    })
    .onConflictDoNothing()
    .returning();
  return inserted.length > 0;
}

async function workspacePrices(workspaceId: number): Promise<OwnPrices> {
  const rows = await db.select().from(modelPrice).where(eq(modelPrice.workspaceId, workspaceId));
  return new Map(rows.map((row) => [priceKey(row.provider, row.model), row]));
}

// What the budget's scope has spent in its current period, in dollars.
async function spentInPeriod(budget: typeof agentBudget.$inferSelect): Promise<number> {
  const since = periodStart(budget.period as Period);
  const scope = scopeCondition(budget);
  const rows = await db
    .select({ total: sql<string>`coalesce(sum(${agentSpend.costUsd}), 0)` })
    .from(agentSpend)
    .where(
      and(eq(agentSpend.workspaceId, budget.workspaceId), scope, gte(agentSpend.createdAt, since)),
    );
  return num(rows[0]?.total);
}

function scopeCondition(budget: typeof agentBudget.$inferSelect) {
  switch (budget.scopeType as ScopeType) {
    case 'team':
      return eq(agentSpend.teamId, Number(budget.scopeId));
    case 'project':
      return eq(agentSpend.projectId, Number(budget.scopeId));
    case 'person':
      return eq(agentSpend.userId, budget.scopeId ?? '');
    default:
      return undefined;
  }
}

// Whether the work is inside the budget's scope. A run counts toward every scope it
// belongs to; work with no person behind it, such as a schedule's, never counts
// toward a person's.
function covers(work: InternalWork, budget: typeof agentBudget.$inferSelect): boolean {
  switch (budget.scopeType as ScopeType) {
    case 'workspace':
      return true;
    case 'team':
      return budget.scopeId === String(work.teamId);
    case 'project':
      return budget.scopeId === String(work.projectId);
    case 'person':
      return work.userId != null && budget.scopeId === work.userId;
  }
}

// Most specific first: a person's cap is reported before the project's, the team's
// or the workspace's it also broke.
const SPECIFICITY: ScopeType[] = ['person', 'project', 'team', 'workspace'];

export async function budgetRefusal(work: InternalWork): Promise<string | null> {
  const workspaceId = await teamWorkspaceId(work.teamId, db);
  const budgets = await db
    .select()
    .from(agentBudget)
    .where(eq(agentBudget.workspaceId, workspaceId));
  if (budgets.length === 0) return null;
  // The ledger is written lazily here, where enforcement needs it current, rather than
  // by a background job: no work starts on a stale figure and nothing runs while the
  // workspace sets no budgets at all.
  await syncAgentSpend();
  for (const scopeType of SPECIFICITY) {
    for (const budget of budgets) {
      if (budget.scopeType !== scopeType || !covers(work, budget)) continue;
      const cap = num(budget.capUsd);
      const spent = await spentInPeriod(budget);
      if (spent >= cap) {
        return (
          `The ${scopeType} budget of $${cap} per ${budget.period} is spent` +
          ` ($${spent.toFixed(2)}); it resets at the end of the current ${budget.period} (UTC)`
        );
      }
    }
  }
  return null;
}

// Installs the budget refusal alongside whatever refusal the build already has, so the
// stock ones keep applying. A budget of zero is a hard stop, and removing a budget
// unblocks the work at once, since every ask reads the rows.
export function installAgentBudgets(): void {
  addRunRefusal(budgetRefusal);
}

function budgetDto(row: typeof agentBudget.$inferSelect, spent: number, scopeName?: string | null) {
  return {
    id: row.id,
    scopeType: row.scopeType,
    scopeId: row.scopeId,
    scopeName: scopeName ?? null,
    period: row.period,
    capUsd: num(row.capUsd),
    spentUsd: spent,
    createdAt: row.createdAt.toISOString(),
  };
}

// The names of the teams, projects and people the budgets target, in one pass: the
// list renders them, and a budget whose target left the workspace keeps its id.
async function scopeNames(rows: (typeof agentBudget.$inferSelect)[]) {
  const teamIds = rows
    .filter((r) => r.scopeType === 'team' && r.scopeId)
    .map((r) => Number(r.scopeId));
  const projectIds = rows
    .filter((r) => r.scopeType === 'project' && r.scopeId)
    .map((r) => Number(r.scopeId));
  const userIds = rows.filter((r) => r.scopeType === 'person' && r.scopeId).map((r) => r.scopeId!);
  const names = new Map<string, string>();
  if (teamIds.length > 0) {
    for (const row of await db
      .select({ id: team.id, name: team.name })
      .from(team)
      .where(inArray(team.id, teamIds))) {
      names.set(`team:${row.id}`, row.name);
    }
  }
  if (projectIds.length > 0) {
    for (const row of await db
      .select({ id: project.id, name: project.name })
      .from(project)
      .where(inArray(project.id, projectIds))) {
      names.set(`project:${row.id}`, row.name);
    }
  }
  if (userIds.length > 0) {
    for (const row of await db
      .select({ id: user.id, name: user.name })
      .from(user)
      .where(inArray(user.id, userIds))) {
      names.set(`person:${row.id}`, row.name);
    }
  }
  return names;
}

async function listBudgets(workspaceId: number) {
  await syncAgentSpend();
  const rows = await db.select().from(agentBudget).where(eq(agentBudget.workspaceId, workspaceId));
  const names = await scopeNames(rows);
  return Promise.all(
    rows.map(async (row) =>
      budgetDto(
        row,
        await spentInPeriod(row),
        row.scopeId ? names.get(`${row.scopeType}:${row.scopeId}`) : null,
      ),
    ),
  );
}

async function scopedTargetExists(
  workspaceId: number,
  scopeType: ScopeType,
  scopeId: string | undefined,
): Promise<void> {
  if (scopeType === 'team') {
    const rows = await db
      .select({ id: team.id })
      .from(team)
      .where(and(eq(team.id, Number(scopeId)), eq(team.workspaceId, workspaceId)));
    if (rows.length === 0) throw new HttpError(400, 'No such team in the workspace');
  }
  if (scopeType === 'project') {
    const rows = await db
      .select({ id: project.id })
      .from(project)
      .innerJoin(team, eq(team.id, project.teamId))
      .where(and(eq(project.id, Number(scopeId)), eq(team.workspaceId, workspaceId)));
    if (rows.length === 0) throw new HttpError(400, 'No such project in the workspace');
  }
}

const scopeTypeSchema = t.Union([
  t.Literal('workspace'),
  t.Literal('team'),
  t.Literal('project'),
  t.Literal('person'),
]);
const periodSchema = t.Union([t.Literal('day'), t.Literal('week'), t.Literal('month')]);

function validScope(body: { scopeType: string; scopeId?: string | null }): void {
  if (body.scopeType === 'workspace') {
    if (body.scopeId) throw new HttpError(400, 'A workspace budget names no target');
  } else if (!body.scopeId) {
    throw new HttpError(400, `A ${body.scopeType} budget names its ${body.scopeType}`);
  }
}

async function assertNoDuplicate(
  workspaceId: number,
  scopeType: string,
  scopeId: string | null,
  period: string,
  exceptId?: number,
): Promise<void> {
  const rows = await db
    .select({ id: agentBudget.id })
    .from(agentBudget)
    .where(
      and(
        eq(agentBudget.workspaceId, workspaceId),
        eq(agentBudget.scopeType, scopeType),
        eq(agentBudget.period, period),
        scopeId ? eq(agentBudget.scopeId, scopeId) : sql`${agentBudget.scopeId} IS NULL`,
      ),
    );
  if (rows.some((row) => row.id !== exceptId)) throw new HttpError(409, 'Budget already set');
}

const budgetParams = t.Object({
  workspaceId: t.Numeric(),
  budgetId: t.Numeric(),
});

export const proAgentBudgetRoutes = new Elysia({
  name: 'pro-agent-budgets',
  detail: { tags: ['Workspaces'] },
})
  .use(authContext)
  .use(guards)

  .get(
    '/workspaces/:workspaceId/agent-budgets',
    async ({ standing }) => listBudgets(standing.workspaceId),
    {
      workspaceManager: true,
      params: workspaceParams,
      response: { 200: t.Array(t.Any()), ...errors(401, 403, 404) },
      detail: {
        summary: 'List the agent budgets',
        description:
          'The budgets of the workspace with what their scope spent in the current period. ' +
          'Budgets cover internal agents only: an external agent writes no traces.',
      },
    },
  )

  .get(
    '/workspaces/:workspaceId/agent-budgets/people',
    async ({ standing }) => {
      // The people a person budget may name: everyone in a team of the workspace,
      // owner and admins included, which the admin-candidate list leaves out.
      return db
        .select({ userId: user.id, name: user.name, email: user.email })
        .from(user)
        .where(workspacePeople(standing.workspaceId))
        .orderBy(user.name);
    },
    {
      workspaceManager: true,
      params: workspaceParams,
      response: { 200: t.Array(t.Any()), ...errors(401, 403, 404) },
      detail: {
        summary: 'List the people a person budget may name',
        description: 'Everyone in a team of the workspace, owner and admins included.',
      },
    },
  )

  .post(
    '/workspaces/:workspaceId/agent-budgets',
    async ({ standing, body, set }) => {
      validScope(body);
      await scopedTargetExists(standing.workspaceId, body.scopeType, body.scopeId ?? undefined);
      await assertNoDuplicate(
        standing.workspaceId,
        body.scopeType,
        body.scopeId ?? null,
        body.period,
      );
      const rows = await db
        .insert(agentBudget)
        .values({
          workspaceId: standing.workspaceId,
          scopeType: body.scopeType,
          scopeId: body.scopeId ?? null,
          period: body.period,
          capUsd: body.capUsd.toFixed(4),
        })
        .returning();
      set.status = 201;
      return budgetDto(rows[0], 0);
    },
    {
      workspaceOwner: true,
      params: workspaceParams,
      body: t.Object({
        scopeType: scopeTypeSchema,
        scopeId: t.Optional(t.String({ maxLength: 64 })),
        period: periodSchema,
        capUsd: t.Number({ minimum: 0 }),
      }),
      response: { 201: t.Any(), ...errors(400, 401, 403, 404, 409) },
      detail: {
        summary: 'Create an agent budget',
        description:
          'Cap what internal agents may spend in dollars per UTC day, week (from Monday) or ' +
          'month over the workspace, one team, one project or one person. Work may start only ' +
          'while every budget covering it has headroom; a cap of zero is a hard stop.',
      },
    },
  )

  .patch(
    '/workspaces/:workspaceId/agent-budgets/:budgetId',
    async ({ standing, params, body }) => {
      if (body.period != null) {
        const current = await db
          .select()
          .from(agentBudget)
          .where(
            and(
              eq(agentBudget.id, params.budgetId),
              eq(agentBudget.workspaceId, standing.workspaceId),
            ),
          );
        if (current.length > 0) {
          await assertNoDuplicate(
            standing.workspaceId,
            current[0].scopeType,
            current[0].scopeId,
            body.period,
            params.budgetId,
          );
        }
      }
      const rows = await db
        .update(agentBudget)
        .set({
          ...(body.capUsd != null ? { capUsd: body.capUsd.toFixed(4) } : {}),
          ...(body.period != null ? { period: body.period } : {}),
        })
        .where(
          and(
            eq(agentBudget.id, params.budgetId),
            eq(agentBudget.workspaceId, standing.workspaceId),
          ),
        )
        .returning();
      if (rows.length === 0) throw new HttpError(404, 'Budget not found');
      return budgetDto(rows[0], await spentInPeriod(rows[0]));
    },
    {
      workspaceOwner: true,
      params: budgetParams,
      body: t.Object({
        capUsd: t.Optional(t.Number({ minimum: 0 })),
        period: t.Optional(periodSchema),
      }),
      response: { 200: t.Any(), ...errors(400, 401, 403, 404) },
      detail: {
        summary: 'Update an agent budget',
        description: 'Change the cap or the period. The scope of a budget does not change.',
      },
    },
  )

  .delete(
    '/workspaces/:workspaceId/agent-budgets/:budgetId',
    async ({ standing, params }) => {
      const rows = await db
        .delete(agentBudget)
        .where(
          and(
            eq(agentBudget.id, params.budgetId),
            eq(agentBudget.workspaceId, standing.workspaceId),
          ),
        )
        .returning();
      if (rows.length === 0) throw new HttpError(404, 'Budget not found');
      return noContent();
    },
    {
      workspaceOwner: true,
      params: budgetParams,
      response: { 204: t.Void(), ...errors(401, 403, 404) },
      detail: {
        summary: 'Delete an agent budget',
        description: 'Stop the budget limiting work; the spend ledger is kept.',
      },
    },
  );
