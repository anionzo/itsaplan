import { Elysia, t } from 'elysia';
import { db, aiAgent, project, team, user } from '@repo/db';
import { pgTable, bigserial, integer, text, jsonb, timestamp } from 'drizzle-orm/pg-core';
import { and, eq, lt, desc, gte, lte, sql, type SQL } from 'drizzle-orm';
import { authContext } from '#shared/auth-context';
import { guards } from '#shared/guards';
import { errors } from '#shared/responses';
import { iso } from '#shared/lib';
import { workspaceParams } from '#modules/workspaces/model';
import {
  setRequestTracker,
  type TrackedAnswer,
  type TrackedRequest,
} from '#shared/request-tracker';
import { onProjectEvent } from '#modules/webhooks/emit';
import { onSessionCreated } from '@repo/auth';

// The audit log of a workspace: every significant action, who did it, on what, when and
// from which client. Capture is passive — the request tracker sees every mutation the
// api serves, including the ones an access guard denies, and project events add what an
// agent does inside a run, which never passes through HTTP. Writes are fire-and-forget:
// an audit outage must never slow or fail the request it tracks.
export const auditEvent = pgTable('audit_event', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  workspaceId: integer('workspace_id'),
  actorUserId: text('actor_user_id'),
  action: text('action').notNull(),
  targetType: text('target_type'),
  targetId: text('target_id'),
  metadata: jsonb('metadata'),
  client: text('client'),
  ip: text('ip'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

// Fields redacted at any depth of a stored body.
const REDACT = /password|token|secret|credential|apikey|api_key|authorization|pairing|offer/i;

function redact(value: unknown, depth = 0): unknown {
  if (depth > 5 || value == null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.slice(0, 20).map((item) => redact(item, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    out[key] = REDACT.test(key) ? '[redacted]' : redact(item, depth + 1);
  }
  return out;
}

function clientOf(request: Request, route: string): string {
  if (route.startsWith('/scim')) return 'scim';
  if (request.headers.has('x-api-key')) return 'api';
  if (request.headers.get('authorization')?.startsWith('Bearer')) return 'api';
  if (request.headers.has('cookie')) return 'web';
  return 'unknown';
}

function ipOf(request: Request): string | null {
  return request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? null;
}

const VERBS: Record<string, string> = {
  POST: 'create',
  PATCH: 'update',
  PUT: 'update',
  DELETE: 'delete',
};

// `DELETE /teams/:teamId/members/:memberId` reads as "delete member". A route whose last
// literal segment is a verb of its own (transfer, verify) keeps the post verb.
function actionOf(method: string, route: string): { action: string; targetType: string | null } {
  const segments = route.split('/').filter(Boolean);
  const literals = segments.filter((segment) => !segment.startsWith(':'));
  const last = literals[literals.length - 1] ?? '';
  const targetType = last.endsWith('s') ? last.slice(0, -1) : last;
  const verb = VERBS[method] ?? method.toLowerCase();
  return {
    action: targetType ? `${verb} ${targetType}` : `${verb} ${route}`,
    targetType: targetType || null,
  };
}

const pendingWrites = new Set<Promise<unknown>>();

function write(row: typeof auditEvent.$inferInsert): void {
  const insert = db
    .insert(auditEvent)
    .values(row)
    .catch((error: unknown) => console.error('[audit-log] write failed:', error))
    .finally(() => pendingWrites.delete(insert));
  pendingWrites.add(insert);
}

// A test reads the rows right after its request ends, where a request only waits for
// the tracking, not the insert: this waits for what is still being written.
export async function flushAuditWrites(): Promise<void> {
  await Promise.all([...pendingWrites]);
}

// The workspace the action lands in, resolved off the route parameters: a workspace id
// directly, or the workspace of the team or the project the route names. Anything else
// resolves to no workspace and only the instance log ever lists it.
async function workspaceOf(params: Record<string, unknown>): Promise<number | null> {
  const direct = Number(params.workspaceId);
  if (Number.isFinite(direct) && direct > 0) return direct;
  const teamId = Number(params.teamId);
  if (Number.isFinite(teamId) && teamId > 0) {
    const [row] = await db.select({ id: team.workspaceId }).from(team).where(eq(team.id, teamId));
    return row?.id ?? null;
  }
  const projectKey = params.projectKey;
  if (typeof projectKey === 'string' && projectKey) {
    const [row] = await db
      .select({ id: team.workspaceId })
      .from(project)
      .innerJoin(team, eq(team.id, project.teamId))
      .where(eq(project.key, projectKey));
    return row?.id ?? null;
  }
  return null;
}

const SKIP_PREFIXES = ['/sync', '/media', '/protected-media', '/api/auth', '/scim'];

function trackMutation(tracked: TrackedRequest) {
  const method = tracked.request.method;
  if (!(method in VERBS)) return undefined;
  if (SKIP_PREFIXES.some((prefix) => tracked.route.startsWith(prefix))) return undefined;
  return async (answer: TrackedAnswer) => {
    const { action, targetType } = actionOf(method, tracked.route);
    let workspaceId: number | null = null;
    try {
      workspaceId = await workspaceOf(tracked.params);
    } catch {
      // An unresolvable target still audits, against no workspace.
    }
    const value = answer.value as Record<string, unknown> | undefined;
    write({
      workspaceId,
      actorUserId: answer.user?.id ?? null,
      action: answer.status >= 400 ? `${action} (denied)` : action,
      targetType,
      targetId:
        typeof value?.id === 'number' || typeof value?.id === 'string' ? String(value.id) : null,
      metadata: redact({
        method,
        route: tracked.route,
        params: tracked.params,
        body: tracked.body,
        status: answer.status,
      }) as Record<string, unknown>,
      client: clientOf(tracked.request, tracked.route),
      ip: ipOf(tracked.request),
    });
  };
}

// What an agent does inside a run never passes through HTTP, so the tracker cannot see
// it; project events carry it. Human actors are left out: their actions arrive through
// the tracker already, and recording both would double every row.
function installProjectEvents(): void {
  onProjectEvent(async (event) => {
    if (typeof event.actor !== 'string') return;
    const [agent] = await db
      .select({ id: aiAgent.id })
      .from(aiAgent)
      .where(eq(aiAgent.userId, event.actor));
    if (!agent) return;
    const [row] = await db
      .select({ workspaceId: team.workspaceId })
      .from(project)
      .innerJoin(team, eq(team.id, project.teamId))
      .where(eq(project.id, event.projectId));
    write({
      workspaceId: row?.workspaceId ?? null,
      actorUserId: event.actor,
      action: event.type,
      targetType: event.type.split('.')[0] ?? null,
      targetId: null,
      metadata: { projectId: event.projectId, source: 'project-event' },
      client: 'agent',
      ip: null,
    });
  });
}

export function installAuditLog(): void {
  setRequestTracker(async (tracked) => trackMutation(tracked));
  installProjectEvents();
  // A sign-in is a GET-less event the tracker never sees: every method funnels through
  // session creation, which carries the ip and the client of the sign-in.
  onSessionCreated(async (session) => {
    write({
      workspaceId: null,
      actorUserId: session.userId,
      action: 'sign in',
      targetType: null,
      targetId: null,
      metadata: { userAgent: session.userAgent ?? null },
      client: session.userAgent ? 'web' : 'unknown',
      ip: session.ipAddress ?? null,
    });
  });
}

export async function sweepAuditLog(retentionDays: number): Promise<number> {
  const cutoff = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1000);
  const deleted = await db
    .delete(auditEvent)
    .where(lt(auditEvent.createdAt, cutoff))
    .returning({ id: auditEvent.id });
  return deleted.length;
}

// --- The workspace read route ------------------------------------------------------

const auditQuery = t.Object({
  cursor: t.Optional(t.String()),
  limit: t.Optional(t.Numeric()),
  actor: t.Optional(t.String()),
  action: t.Optional(t.String()),
  targetType: t.Optional(t.String()),
  from: t.Optional(t.String()),
  to: t.Optional(t.String()),
});

export const proAuditLogRoutes = new Elysia({
  name: 'pro-audit-log',
  detail: { tags: ['Workspaces'] },
})
  .use(authContext)
  .use(guards)

  .get(
    '/workspaces/:workspaceId/audit-log',
    async ({ standing, query }) => {
      const limit = Math.min(Math.max(query.limit ?? 50, 1), 100);
      const conditions: SQL[] = [eq(auditEvent.workspaceId, standing.workspaceId)];
      if (query.actor) conditions.push(eq(auditEvent.actorUserId, query.actor));
      if (query.action)
        conditions.push(sql`${auditEvent.action} ILIKE ${'%' + query.action + '%'}`);
      if (query.targetType) conditions.push(eq(auditEvent.targetType, query.targetType));
      if (query.from) conditions.push(gte(auditEvent.createdAt, new Date(query.from)));
      if (query.to) conditions.push(lte(auditEvent.createdAt, new Date(query.to)));
      if (query.cursor) {
        const [createdAt, id] = query.cursor.split('|');
        conditions.push(
          sql`(${auditEvent.createdAt}, ${auditEvent.id}) < (${new Date(createdAt!).toISOString()}::timestamptz, ${Number(id)})`,
        );
      }
      const rows = await db
        .select({ event: auditEvent, actorName: user.name })
        .from(auditEvent)
        .leftJoin(user, eq(user.id, auditEvent.actorUserId))
        .where(and(...conditions))
        .orderBy(desc(auditEvent.createdAt), desc(auditEvent.id))
        .limit(limit + 1);
      const page = rows.slice(0, limit);
      const last = page[page.length - 1]?.event;
      return {
        items: page.map(({ event: row, actorName }) => ({
          id: row.id,
          actorUserId: row.actorUserId,
          actorName: actorName ?? null,
          action: row.action,
          targetType: row.targetType,
          targetId: row.targetId,
          metadata: row.metadata,
          client: row.client,
          ip: row.ip,
          createdAt: iso(row.createdAt),
        })),
        nextCursor: rows.length > limit && last ? `${iso(last.createdAt)}|${last.id}` : null,
      };
    },
    {
      workspaceManager: true,
      params: workspaceParams,
      query: auditQuery,
      response: { 200: t.Any(), ...errors(401, 403, 404) },
      detail: {
        summary: 'Read the workspace audit log',
        description:
          'Every significant action in the workspace, newest first, cursor-paged. Rows are ' +
          'append-only: only the retention sweep deletes them.',
      },
    },
  );
