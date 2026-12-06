import { createHash } from 'node:crypto';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { db, issue, project } from '@repo/db';
import { requireTeamPermission } from '#shared/access';
import type { PermissionResource } from '#shared/permissions';
import { escapeLike, HttpError, iso, pgErrorCode } from '#shared/lib';
import { slpHub, slpSession, slpSessionEvent } from './tables';

const EVENT_KINDS = new Set(['created', 'registered', 'status']);
const EVENT_FIELDS = new Set([
  'ts',
  'hubId',
  'host',
  'project',
  'by',
  'event',
  'agentId',
  'parentId',
  'name',
  'role',
  'provider',
  'model',
  'thinking',
  'task',
  'report',
  'cwd',
  'status',
  'workspaceId',
  'issueKey',
]);
const LONG_FIELDS = new Set(['task', 'report', 'cwd', 'status']);
const STATE_FIELDS = [
  ['handed_off', ['handoff', 'handed off']],
  ['archived', ['archived', 'archive']],
  ['closed', ['closed', 'done', 'exited', 'finished', 'terminated']],
  ['idle', ['idle', 'waiting', 'sleep']],
  ['running', ['running', 'working', 'busy', 'started']],
] as const;

type HubRow = typeof slpHub.$inferSelect;
type SessionRow = typeof slpSession.$inferSelect;

type HubInput = {
  hubId: string;
  name: string;
  host: string;
  os: string;
  path?: string | null;
  toolkitRemote?: string | null;
  toolkitCommit?: string | null;
  installedByAgent?: string | null;
  installedByProvider?: string | null;
  updatedByAgent?: string | null;
  installedAt?: string | null;
  updatedAt?: string | null;
  projects?: string[];
  paseoServerId?: string | null;
  paseoAppBaseUrl?: string | null;
};

function present<T>(value: T | null | undefined): value is T {
  return value !== null && value !== undefined;
}

function parseIso(value: string | null | undefined, field: string): Date | null {
  if (value == null) return null;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) {
    throw new HttpError(400, `${field} must be an ISO-8601 timestamp with a timezone`);
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new HttpError(400, `${field} is not a valid timestamp`);
  return date;
}

function normalizeIso(value: string): string {
  return new Date(value).toISOString();
}

function assertPaseoBaseUrl(value: string | null | undefined): void {
  if (!value) return;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new HttpError(400, 'paseoAppBaseUrl must be an HTTPS origin');
  }
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    (url.pathname !== '/' && url.pathname !== '')
  ) {
    throw new HttpError(400, 'paseoAppBaseUrl must be an HTTPS origin without credentials or path');
  }
}

function normalizePaseoBaseUrl(value: string | null | undefined): string | null {
  const trimmed = value?.trim().replace(/\/+$/, '') ?? '';
  if (!trimmed) return null;
  assertPaseoBaseUrl(trimmed);
  return trimmed;
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.entries(value as Record<string, unknown>)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, entry]) => `${JSON.stringify(key)}:${canonical(entry)}`)
      .join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

function dedupKey(payload: Record<string, unknown>): string {
  return createHash('sha256').update(canonical(payload), 'utf8').digest('hex');
}

function statusState(status: unknown): string | null {
  const lower = typeof status === 'string' ? status.toLowerCase() : '';
  for (const [state, words] of STATE_FIELDS) {
    if (words.some((word) => lower.includes(word))) return state;
  }
  return null;
}

function inferState(kind: string, status: unknown, previous?: string | null): string {
  const explicit = statusState(status);
  if (explicit) return explicit;
  if (kind === 'created' || kind === 'registered') return 'running';
  return previous ?? 'unknown';
}

function hubDto(row: HubRow, counts?: Record<string, number>) {
  return {
    id: row.id,
    teamId: row.teamId,
    name: row.name,
    host: row.host,
    os: row.os,
    path: row.path,
    toolkitRemote: row.toolkitRemote,
    toolkitCommit: row.toolkitCommit,
    installedByAgent: row.installedByAgent,
    installedByProvider: row.installedByProvider,
    updatedByAgent: row.updatedByAgent,
    installedAt: row.installedAt ? iso(row.installedAt) : null,
    updatedAtSource: row.updatedAtSource ? iso(row.updatedAtSource) : null,
    projects: row.projects,
    ownerKeyId: row.ownerKeyId,
    paseoServerId: row.paseoServerId,
    paseoAppBaseUrl: row.paseoAppBaseUrl,
    lastSeenAt: iso(row.lastSeenAt),
    sessionCounts: counts ?? {},
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  };
}

type SessionIssueRef = { key: string };

function sessionDto(
  row: SessionRow,
  context: { host?: string | null; issue?: SessionIssueRef | null } = {},
) {
  return {
    hubId: row.hubId,
    teamId: row.teamId,
    agentId: row.agentId,
    host: context.host ?? null,
    projectKey: row.projectKey,
    role: row.role,
    name: row.name,
    provider: row.provider,
    model: row.model,
    thinking: row.thinking,
    parentAgentId: row.parentAgentId,
    taskRef: row.taskRef,
    reportPath: row.reportPath,
    cwd: row.cwd,
    statusText: row.statusText,
    paseoWorkspaceId: row.paseoWorkspaceId,
    state: row.state,
    issueId: row.issueId,
    issueKey: context.issue?.key ?? null,
    issueLinkLocked: row.issueLinkLocked,
    startedAt: iso(row.startedAt),
    lastEventAt: iso(row.lastEventAt),
    archivedAt: row.archivedAt ? iso(row.archivedAt) : null,
    updatedAt: iso(row.updatedAt),
  };
}

async function sessionContexts(teamId: number, rows: SessionRow[]) {
  const issueIds = [...new Set(rows.map((row) => row.issueId).filter((id) => id != null))];
  const [hubs, issues] = await Promise.all([
    db.select({ id: slpHub.id, host: slpHub.host }).from(slpHub).where(eq(slpHub.teamId, teamId)),
    issueIds.length
      ? db
          .select({
            id: issue.id,
            sequenceNumber: issue.sequenceNumber,
            projectKey: project.key,
          })
          .from(issue)
          .innerJoin(project, eq(issue.projectId, project.id))
          .where(inArray(issue.id, issueIds))
      : Promise.resolve([]),
  ]);
  const hosts = new Map(hubs.map((hub) => [hub.id, hub.host]));
  const issueRefs = new Map(
    issues.map((row) => [row.id, { key: `${row.projectKey}-${row.sequenceNumber}` }]),
  );
  return (row: SessionRow) => ({
    host: hosts.get(row.hubId) ?? null,
    issue: row.issueId == null ? null : (issueRefs.get(row.issueId) ?? null),
  });
}

async function getHub(teamId: number, hubId: string): Promise<HubRow> {
  const [hub] = await db.select().from(slpHub).where(eq(slpHub.id, hubId));
  if (!hub || hub.teamId !== teamId) throw new HttpError(404, 'SLP hub not found');
  return hub;
}

function assertHubWritable(hub: HubRow, apiKeyId: string | null): void {
  if (hub.ownerKeyId && apiKeyId && hub.ownerKeyId !== apiKeyId) {
    throw new HttpError(403, 'This hub is owned by another API key');
  }
}

export async function upsertHub(
  teamId: number,
  hubId: string,
  input: HubInput,
  apiKeyId: string | null,
) {
  if (input.hubId !== hubId) throw new HttpError(400, 'hubId must match the path');
  const isMachineKey = apiKeyId !== null;
  const normalizedBaseUrl = isMachineKey ? null : normalizePaseoBaseUrl(input.paseoAppBaseUrl);
  const installedAt = parseIso(input.installedAt, 'installedAt');
  const updatedAtSource = parseIso(input.updatedAt, 'updatedAt');
  const now = new Date();
  const rows = await db.select().from(slpHub).where(eq(slpHub.id, hubId)).limit(1);
  const existing = rows[0];
  if (existing && existing.teamId !== teamId) throw new HttpError(404, 'SLP hub not found');
  if (existing) assertHubWritable(existing, apiKeyId);

  const machine = {
    name: input.name,
    host: input.host,
    os: input.os,
    path: input.path ?? null,
    toolkitRemote: input.toolkitRemote ?? null,
    toolkitCommit: input.toolkitCommit ?? null,
    installedByAgent: input.installedByAgent ?? null,
    installedByProvider: input.installedByProvider ?? null,
    updatedByAgent: input.updatedByAgent ?? null,
    installedAt,
    updatedAtSource,
    projects: input.projects ?? [],
    lastSeenAt: now,
    updatedAt: now,
  };
  const mergeOnly = {
    paseoServerId: input.paseoServerId || existing?.paseoServerId || null,
    paseoAppBaseUrl: isMachineKey
      ? (existing?.paseoAppBaseUrl ?? null)
      : (normalizedBaseUrl ?? existing?.paseoAppBaseUrl ?? null),
  };

  if (!existing) {
    const [created] = await db
      .insert(slpHub)
      .values({
        id: hubId,
        teamId,
        ...machine,
        ...mergeOnly,
        ownerKeyId: apiKeyId,
      })
      .returning();
    return hubDto(created);
  }

  const [updated] = await db
    .update(slpHub)
    .set({
      ...machine,
      ...mergeOnly,
      ownerKeyId: existing.ownerKeyId ?? apiKeyId,
    })
    .where(eq(slpHub.id, hubId))
    .returning();
  return hubDto(updated);
}

export async function patchHub(
  teamId: number,
  hubId: string,
  input: {
    paseoServerId?: string | null;
    paseoAppBaseUrl?: string | null;
    clearOwnerKey?: boolean;
  },
) {
  await getHub(teamId, hubId);
  const set: Partial<typeof slpHub.$inferInsert> = { updatedAt: new Date() };
  if ('paseoServerId' in input) set.paseoServerId = input.paseoServerId ?? null;
  if ('paseoAppBaseUrl' in input)
    set.paseoAppBaseUrl = normalizePaseoBaseUrl(input.paseoAppBaseUrl);
  if (input.clearOwnerKey) set.ownerKeyId = null;
  const [updated] = await db.update(slpHub).set(set).where(eq(slpHub.id, hubId)).returning();
  return hubDto(updated);
}

export async function listHubs(teamId: number) {
  const hubs = await db
    .select()
    .from(slpHub)
    .where(eq(slpHub.teamId, teamId))
    .orderBy(desc(slpHub.lastSeenAt));
  const rows = await db
    .select({ hubId: slpSession.hubId, state: slpSession.state, count: sql<number>`count(*)` })
    .from(slpSession)
    .where(eq(slpSession.teamId, teamId))
    .groupBy(slpSession.hubId, slpSession.state);
  const counts = new Map<string, Record<string, number>>();
  for (const row of rows) {
    const entry = counts.get(row.hubId) ?? {};
    entry[row.state] = Number(row.count);
    counts.set(row.hubId, entry);
  }
  return hubs.map((hub) => hubDto(hub, counts.get(hub.id)));
}

export async function readHub(teamId: number, hubId: string) {
  return hubDto(await getHub(teamId, hubId));
}

type ValidatedEvent = {
  payload: Record<string, unknown>;
  kind: string;
  ts: Date;
  dedupKey: string;
};

function invalid(reason: string): { event: null; reason: string } {
  return { event: null, reason };
}

function validateEvent(
  raw: unknown,
  hubId: string,
): { event: ValidatedEvent | null; reason?: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw))
    return invalid('line must be an object');
  const serialized = JSON.stringify(raw);
  if (!serialized || Buffer.byteLength(serialized, 'utf8') > 16 * 1024) {
    return invalid('event exceeds 16 KiB');
  }
  const source = raw as Record<string, unknown>;
  for (const required of ['ts', 'event', 'agentId']) {
    if (typeof source[required] !== 'string' || !source[required]) {
      return invalid(`${required} is required`);
    }
  }
  if (typeof source.hubId === 'string' && source.hubId !== hubId)
    return invalid('hubId does not match the path');
  if (source.hubId != null && typeof source.hubId !== 'string')
    return invalid('hubId must be a string');
  const kind = source.event as string;
  if (!EVENT_KINDS.has(kind)) return invalid('event must be created, registered or status');
  if (typeof source.ts !== 'string') return invalid('ts must be a string');
  let ts: Date;
  try {
    ts = parseIso(source.ts, 'ts') as Date;
  } catch (error) {
    return invalid(error instanceof HttpError ? error.message : 'ts is invalid');
  }

  const payload: Record<string, unknown> = { hubId };
  for (const field of EVENT_FIELDS) {
    if (field === 'hubId' || !(field in source)) continue;
    const value = source[field];
    if (typeof value !== 'string') return invalid(`${field} must be a string`);
    const limit = LONG_FIELDS.has(field) ? 4000 : 2000;
    if (value.length > limit) return invalid(`${field} exceeds ${limit} characters`);
    if (field === 'agentId' && !value) return invalid('agentId is required');
    payload[field] = value;
  }
  payload.ts = normalizeIso(source.ts);
  payload.event = kind;
  payload.agentId = source.agentId;
  return {
    event: {
      payload,
      kind,
      ts,
      dedupKey: dedupKey(payload),
    },
  };
}

async function issueIdForKey(teamId: number, key: string): Promise<number | null> {
  const match = /^([A-Za-z][A-Za-z0-9]*)-(\d+)$/.exec(key.trim());
  if (!match) return null;
  const rows = await db
    .select({ id: issue.id })
    .from(issue)
    .innerJoin(project, eq(issue.projectId, project.id))
    .where(
      and(
        eq(project.teamId, teamId),
        sql`upper(${project.key}) = ${match[1].toUpperCase()}`,
        eq(issue.sequenceNumber, Number(match[2])),
      ),
    )
    .limit(1);
  return rows[0]?.id ?? null;
}

async function assertIssueInTeam(teamId: number, issueId: number): Promise<void> {
  const rows = await db
    .select({ id: issue.id })
    .from(issue)
    .innerJoin(project, eq(issue.projectId, project.id))
    .where(and(eq(project.teamId, teamId), eq(issue.id, issueId)))
    .limit(1);
  if (!rows[0]) throw new HttpError(400, 'The issue is not in this team');
}

function metadataFromPayload(payload: Record<string, unknown>) {
  return {
    projectKey: payload.project,
    role: payload.role,
    name: payload.name,
    provider: payload.provider,
    model: payload.model,
    thinking: payload.thinking,
    parentAgentId: payload.parentId,
    taskRef: payload.task,
    reportPath: payload.report,
    cwd: payload.cwd,
    statusText: payload.status,
    paseoWorkspaceId: payload.workspaceId,
  } as const;
}

export async function ingestEvents(
  teamId: number,
  hubId: string,
  lines: unknown[],
  apiKeyId: string | null,
) {
  const hub = await getHub(teamId, hubId);
  assertHubWritable(hub, apiKeyId);
  const validated = lines.map((line, index) => ({ index, ...validateEvent(line, hubId) }));
  const acceptedLines = validated
    .filter((line): line is typeof line & { event: ValidatedEvent } => line.event !== null)
    .sort((a, b) => a.event.ts.getTime() - b.event.ts.getTime() || a.index - b.index);
  const results = validated
    .map((line) => ({ index: line.index, reason: line.reason }))
    .filter((line) => line.reason);
  let accepted = 0;
  let duplicates = 0;

  for (const line of acceptedLines) {
    const event = line.event;
    const issueId =
      typeof event.payload.issueKey === 'string'
        ? await issueIdForKey(teamId, event.payload.issueKey)
        : null;
    try {
      await db.transaction(async (tx) => {
        await tx.execute(sql`select id from slp_hub where id = ${hubId} for update`);
        await tx.insert(slpSessionEvent).values({
          hubId,
          agentId: event.payload.agentId as string,
          kind: event.kind,
          payload: event.payload,
          ts: event.ts,
          dedupKey: event.dedupKey,
        });

        const rows = await tx
          .select()
          .from(slpSession)
          .where(
            and(
              eq(slpSession.hubId, hubId),
              eq(slpSession.agentId, event.payload.agentId as string),
            ),
          )
          .limit(1);
        const existing = rows[0];
        const metadata = metadataFromPayload(event.payload);
        const inferred = inferState(event.kind, event.payload.status, existing?.state);
        const archivedAt = statusState(event.payload.status) === 'archived' ? event.ts : null;

        if (!existing) {
          const values: typeof slpSession.$inferInsert = {
            hubId,
            teamId,
            agentId: event.payload.agentId as string,
            state: inferred,
            startedAt: event.ts,
            lastEventAt: event.ts,
            archivedAt,
            issueId,
            updatedAt: new Date(),
          };
          for (const [key, value] of Object.entries(metadata)) {
            if (present(value)) (values as Record<string, unknown>)[key] = value;
          }
          await tx.insert(slpSession).values(values);
          return;
        }

        const set: Partial<typeof slpSession.$inferInsert> = {};
        if (event.ts.getTime() < existing.startedAt.getTime()) set.startedAt = event.ts;
        if (event.ts.getTime() > existing.lastEventAt.getTime()) {
          set.lastEventAt = event.ts;
          set.state = inferred;
          for (const [key, value] of Object.entries(metadata)) {
            if (present(value)) (set as Record<string, unknown>)[key] = value;
          }
          if (!existing.issueLinkLocked && issueId != null) set.issueId = issueId;
        } else {
          for (const [key, value] of Object.entries(metadata)) {
            if (!present(value) || key === 'statusText') continue;
            if ((existing as unknown as Record<string, unknown>)[key] == null) {
              (set as Record<string, unknown>)[key] = value;
            }
          }
          if (!existing.issueLinkLocked && existing.issueId == null && issueId != null)
            set.issueId = issueId;
        }
        if (archivedAt && (!existing.archivedAt || event.ts < existing.archivedAt)) {
          set.archivedAt = archivedAt;
        }
        if (Object.keys(set).length > 0) {
          set.updatedAt = new Date();
          await tx
            .update(slpSession)
            .set(set)
            .where(and(eq(slpSession.hubId, hubId), eq(slpSession.agentId, existing.agentId)));
        }
      });
      accepted += 1;
    } catch (error) {
      if (pgErrorCode(error) !== '23505') throw error;
      duplicates += 1;
    }
  }

  await db
    .update(slpHub)
    .set({ lastSeenAt: new Date(), updatedAt: new Date() })
    .where(eq(slpHub.id, hubId));
  return { accepted, duplicates, rejected: results };
}

export async function listSessions(
  teamId: number,
  query: {
    hubId?: string;
    project?: string;
    role?: string;
    state?: string;
    issueId?: number;
    q?: string;
  },
  window: { limit: number; offset: number },
) {
  const conditions = [eq(slpSession.teamId, teamId)];
  if (query.hubId) conditions.push(eq(slpSession.hubId, query.hubId));
  if (query.project) conditions.push(eq(slpSession.projectKey, query.project));
  if (query.role) conditions.push(eq(slpSession.role, query.role));
  if (query.state) conditions.push(eq(slpSession.state, query.state));
  if (query.issueId != null) conditions.push(eq(slpSession.issueId, query.issueId));
  if (query.q) {
    const q = query.q;
    const substring = `%${escapeLike(q)}%`;
    const prefix = `${escapeLike(q)}%`;
    conditions.push(sql`(
      ${slpSession.agentId} = ${q}
      or (${q.length} >= 7 and ${slpSession.agentId} ilike ${prefix} escape '\\')
      or ${slpSession.name} ilike ${substring} escape '\\'
      or ${slpSession.taskRef} ilike ${substring} escape '\\'
    )`);
  }
  const where = and(...conditions);
  const [items, totalRows] = await Promise.all([
    db
      .select()
      .from(slpSession)
      .where(where)
      .orderBy(desc(slpSession.lastEventAt), asc(slpSession.hubId), asc(slpSession.agentId))
      .limit(window.limit)
      .offset(window.offset),
    db
      .select({ count: sql<number>`count(*)` })
      .from(slpSession)
      .where(where),
  ]);
  const context = await sessionContexts(teamId, items);
  return {
    items: items.map((row) => sessionDto(row, context(row))),
    total: Number(totalRows[0]?.count ?? 0),
  };
}

export async function sessionTree(teamId: number, hubId: string, agentId: string) {
  await getHub(teamId, hubId);
  const rows = await db
    .select()
    .from(slpSession)
    .where(and(eq(slpSession.teamId, teamId), eq(slpSession.hubId, hubId)));
  const byAgent = new Map(rows.map((row) => [row.agentId, row]));
  const session = byAgent.get(agentId);
  if (!session) throw new HttpError(404, 'SLP session not found');

  const ancestors: SessionRow[] = [];
  const seen = new Set([agentId]);
  let parent = session.parentAgentId ? byAgent.get(session.parentAgentId) : undefined;
  while (parent && !seen.has(parent.agentId)) {
    ancestors.unshift(parent);
    seen.add(parent.agentId);
    parent = parent.parentAgentId ? byAgent.get(parent.parentAgentId) : undefined;
  }

  const descendants: SessionRow[] = [];
  const seenDescendants = new Set([agentId]);
  const visit = (row: SessionRow) => {
    const children = rows
      .filter((candidate) => candidate.parentAgentId === row.agentId)
      .sort(
        (a, b) =>
          a.startedAt.getTime() - b.startedAt.getTime() || a.agentId.localeCompare(b.agentId),
      );
    for (const child of children) {
      if (seenDescendants.has(child.agentId)) continue;
      seenDescendants.add(child.agentId);
      descendants.push(child);
      visit(child);
    }
  };
  visit(session);
  descendants.sort(
    (a, b) => a.startedAt.getTime() - b.startedAt.getTime() || a.agentId.localeCompare(b.agentId),
  );
  const treeRows = [session, ...ancestors, ...descendants];
  const context = await sessionContexts(teamId, treeRows);
  return {
    session: sessionDto(session, context(session)),
    ancestors: ancestors.map((row) => sessionDto(row, context(row))),
    descendants: descendants.map((row) => sessionDto(row, context(row))),
  };
}

export async function searchIssueOptions(teamId: number, q: string) {
  const pattern = `%${escapeLike(q.trim())}%`;
  const rows = await db
    .select({
      id: issue.id,
      sequenceNumber: issue.sequenceNumber,
      title: issue.title,
      archivedAt: issue.archivedAt,
      projectId: project.id,
      projectKey: project.key,
    })
    .from(issue)
    .innerJoin(project, eq(issue.projectId, project.id))
    .where(
      and(
        eq(project.teamId, teamId),
        sql`(
          ${issue.title} ilike ${pattern} escape '\\'
          or (${project.key} || '-' || ${issue.sequenceNumber}::text) ilike ${pattern} escape '\\'
        )`,
      ),
    )
    .orderBy(asc(project.key), desc(issue.updatedAt))
    .limit(20);
  return rows.map((row) => ({
    id: row.id,
    identifier: `${row.projectKey}-${row.sequenceNumber}`,
    title: row.title,
    archived: row.archivedAt != null,
    projectId: row.projectId,
    projectKey: row.projectKey,
  }));
}

export async function patchSession(
  teamId: number,
  hubId: string,
  agentId: string,
  input: { issueId?: number | null; issueLinkLocked?: boolean },
) {
  await getHub(teamId, hubId);
  const rows = await db
    .select()
    .from(slpSession)
    .where(
      and(
        eq(slpSession.teamId, teamId),
        eq(slpSession.hubId, hubId),
        eq(slpSession.agentId, agentId),
      ),
    )
    .limit(1);
  if (!rows[0]) throw new HttpError(404, 'SLP session not found');
  if (!('issueId' in input) && input.issueLinkLocked === undefined) {
    throw new HttpError(400, 'Nothing to update');
  }
  if (input.issueId != null) await assertIssueInTeam(teamId, input.issueId);
  const set: Partial<typeof slpSession.$inferInsert> = {};
  if ('issueId' in input) set.issueId = input.issueId ?? null;
  set.issueLinkLocked = input.issueLinkLocked ?? true;
  set.updatedAt = new Date();
  const [updated] = await db
    .update(slpSession)
    .set(set)
    .where(and(eq(slpSession.hubId, hubId), eq(slpSession.agentId, agentId)))
    .returning();
  const context = await sessionContexts(teamId, [updated]);
  return sessionDto(updated, context(updated));
}

async function mayReadRegistry(teamId: number, userId: string): Promise<boolean> {
  try {
    await requireTeamPermission(
      teamId,
      { id: userId },
      'slp_registry' as PermissionResource,
      'read',
    );
    return true;
  } catch (error) {
    if (error instanceof HttpError && (error.status === 403 || error.status === 404)) return false;
    throw error;
  }
}

// The live marker for one team's registry. It is computed rather than a revision row:
// revision.project_id is project-scoped, while this scope is keyed by the team. Counts
// catch inserts, updated_at catches projection and administration writes, and the event
// id catches accepted lineage lines. Null means the caller may not watch the scope.
export async function slpRegistryRevision(teamId: number, userId: string): Promise<string | null> {
  if (!(await mayReadRegistry(teamId, userId))) return null;
  const rows = await db.execute<{
    hub_count: string;
    hub_rev: string;
    session_count: string;
    session_rev: string;
    event_count: string;
    event_rev: string;
  }>(sql`
    select
      (select count(*) from slp_hub where team_id = ${teamId})::text as hub_count,
      coalesce((select extract(epoch from max(updated_at)) from slp_hub where team_id = ${teamId})::text, '0') as hub_rev,
      (select count(*) from slp_session where team_id = ${teamId})::text as session_count,
      coalesce((select extract(epoch from max(updated_at)) from slp_session where team_id = ${teamId})::text, '0') as session_rev,
      (select count(*) from slp_session_event where hub_id in (select id from slp_hub where team_id = ${teamId}))::text as event_count,
      coalesce((select max(id) from slp_session_event where hub_id in (select id from slp_hub where team_id = ${teamId}))::text, '0') as event_rev
  `);
  const row = rows[0];
  if (!row || Object.values(row).every((value) => value === '0')) return null;
  return [
    row.hub_count,
    row.hub_rev,
    row.session_count,
    row.session_rev,
    row.event_count,
    row.event_rev,
  ].join(':');
}
