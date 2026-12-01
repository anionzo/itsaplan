import { createHash, randomBytes, randomInt } from 'node:crypto';
import { Elysia, t } from 'elysia';
import { db, getInstanceEmailConfig, project, projectColumn } from '@repo/db';
import { sendEmail } from '@repo/mailer';
import { pgTable, serial, integer, text, boolean, timestamp } from 'drizzle-orm/pg-core';
import { and, eq, gt, isNull, desc } from 'drizzle-orm';
import { authContext } from '#shared/auth-context';
import { guards } from '#shared/guards';
import { errors } from '#shared/responses';
import { HttpError } from '#shared/lib';
import { getProjectById } from '#modules/projects/service';
import { requireUser } from '#shared/access';

import { createIssue } from '#modules/issues/service';
import { createComment } from '#modules/issues/activity';
import { workspaceParams } from '#modules/workspaces/model';

// The workspace requests portal: outsiders prove their email with a code, file
// requests that land as issues, and follow the answers the team marks visible.
// Portal users are never better-auth accounts; the tokens here are hashed at rest.
// Public routes mount outside the planner session guard, as the forms do.
export const workspacePortal = pgTable('workspace_portal', {
  id: serial('id').primaryKey(),
  workspaceId: integer('workspace_id').notNull().unique(),
  enabled: boolean('enabled').notNull().default(false),
  name: text('name').notNull().default(''),
  slug: text('slug').notNull().unique(),
  projectKey: text('project_key'),
  targetColumnId: integer('target_column_id'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const portalRequester = pgTable('portal_requester', {
  id: serial('id').primaryKey(),
  workspaceId: integer('workspace_id').notNull(),
  email: text('email').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const portalCode = pgTable('portal_code', {
  id: serial('id').primaryKey(),
  requesterId: integer('requester_id').notNull(),
  codeHash: text('code_hash').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  attempts: integer('attempts').notNull().default(0),
  consumedAt: timestamp('consumed_at', { withTimezone: true }),
});

export const portalSession = pgTable('portal_session', {
  id: serial('id').primaryKey(),
  requesterId: integer('requester_id').notNull(),
  tokenHash: text('token_hash').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const portalRequest = pgTable('portal_request', {
  id: serial('id').primaryKey(),
  issueId: integer('issue_id').notNull().unique(),
  requesterId: integer('requester_id').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const portalVisibleComment = pgTable('portal_visible_comment', {
  commentId: integer('comment_id').primaryKey(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

// Per-IP buckets for the public endpoints: the code endpoint is the spam vector
// (each request sends an email), so it is the tightest.
const buckets = new Map<string, number[]>();
function rateLimited(key: string, limit: number, windowMs = 60_000): boolean {
  const now = Date.now();
  const stamps = (buckets.get(key) ?? []).filter((at) => now - at < windowMs);
  if (stamps.length >= limit) {
    buckets.set(key, stamps);
    return true;
  }
  stamps.push(now);
  buckets.set(key, stamps);
  return false;
}

async function sendPortalEmail(to: string, subject: string, text: string): Promise<void> {
  const config = await getInstanceEmailConfig();
  if (!config) {
    console.warn('[portal] no email provider configured, dropping mail:', subject);
    return;
  }
  const result = await sendEmail(config, {
    to,
    subject,
    text,
    html: `<pre style="font-family:inherit">${text.replace(/</g, '&lt;')}</pre>`,
  });
  if (!result.ok) console.error('[portal] email send failed:', result.error);
}

async function portalBySlug(slug: string) {
  const rows = await db.select().from(workspacePortal).where(eq(workspacePortal.slug, slug));
  if (rows.length === 0) throw new HttpError(404, 'Portal not found');
  return rows[0];
}

function assertEnabled(portal: typeof workspacePortal.$inferSelect) {
  if (!portal.enabled) throw new HttpError(404, 'Portal not found');
}

type Session = { requesterId: number; workspaceId: number; email: string };

async function resolveSession(
  portal: typeof workspacePortal.$inferSelect,
  headers: Headers,
): Promise<Session> {
  const token =
    headers.get('x-portal-token') ?? headers.get('authorization')?.replace(/^Bearer /, '');
  if (!token) throw new HttpError(401, 'Sign in first');
  const rows = await db
    .select({
      requesterId: portalSession.requesterId,
      email: portalRequester.email,
      workspaceId: portalRequester.workspaceId,
    })
    .from(portalSession)
    .innerJoin(portalRequester, eq(portalRequester.id, portalSession.requesterId))
    .where(
      and(eq(portalSession.tokenHash, sha256(token)), gt(portalSession.expiresAt, new Date())),
    );
  if (rows.length === 0 || rows[0].workspaceId !== portal.workspaceId) {
    throw new HttpError(401, 'Sign in first');
  }
  return rows[0];
}

function clientIp(request: Request): string {
  return request.headers.get('x-forwarded-for')?.split(',')[0].trim() ?? 'unknown';
}

const slugParams = t.Object({ slug: t.String({ maxLength: 128 }) });

export const proPortalPublicRoutes = new Elysia({
  name: 'pro-portal-public',
  detail: { tags: ['Portal'] },
})
  .get(
    '/p/portal/:slug',
    async ({ params }) => {
      const portal = await portalBySlug(params.slug);
      assertEnabled(portal);
      return { name: portal.name, slug: portal.slug };
    },
    {
      params: slugParams,
      response: { 200: t.Any(), ...errors(404) },
      detail: { summary: 'Read the portal display config' },
    },
  )

  .post(
    '/p/portal/:slug/code',
    async ({ params, body, request, set }) => {
      const portal = await portalBySlug(params.slug);
      assertEnabled(portal);
      if (rateLimited(`code:${clientIp(request)}`, 5))
        throw new HttpError(429, 'Too many requests');
      const email = body.email.trim().toLowerCase();
      // Always 204, whatever happens past the shape checks — the answer must never say
      // whether an address has been here (R1).
      const [requester] = await db
        .insert(portalRequester)
        .values({ workspaceId: portal.workspaceId, email })
        .onConflictDoNothing()
        .returning();
      let requesterId = requester?.id;
      if (requesterId == null) {
        const existing = await db
          .select()
          .from(portalRequester)
          .where(
            and(
              eq(portalRequester.workspaceId, portal.workspaceId),
              eq(portalRequester.email, email),
            ),
          );
        requesterId = existing[0]?.id;
      }
      if (requesterId != null) {
        // One active code at a time: a new request consumes the old ones (R5).
        await db
          .update(portalCode)
          .set({ consumedAt: new Date() })
          .where(and(eq(portalCode.requesterId, requesterId), isNull(portalCode.consumedAt)));
        const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
        await db.insert(portalCode).values({
          requesterId,
          codeHash: sha256(code),
          expiresAt: new Date(Date.now() + 10 * 60_000),
        });
        await sendPortalEmail(
          email,
          'Your sign-in code',
          `Your sign-in code is ${code}. It expires in 10 minutes.`,
        );
      }
      set.status = 204;
      return;
    },
    {
      params: slugParams,
      body: t.Object({ email: t.String({ format: 'email', maxLength: 320 }) }),
      response: { 204: t.Void(), ...errors(400, 404, 429) },
      detail: { summary: 'Email a sign-in code. Always answers 204.' },
    },
  )

  .post(
    '/p/portal/:slug/session',
    async ({ params, body, request }) => {
      const portal = await portalBySlug(params.slug);
      assertEnabled(portal);
      if (rateLimited(`session:${clientIp(request)}`, 10))
        throw new HttpError(429, 'Too many attempts');
      const email = body.email.trim().toLowerCase();
      const rows = await db
        .select({
          id: portalCode.id,
          requesterId: portalCode.requesterId,
          attempts: portalCode.attempts,
        })
        .from(portalCode)
        .innerJoin(portalRequester, eq(portalRequester.id, portalCode.requesterId))
        .where(
          and(
            eq(portalRequester.workspaceId, portal.workspaceId),
            eq(portalRequester.email, email),
            eq(portalCode.codeHash, sha256(body.code)),
            isNull(portalCode.consumedAt),
            gt(portalCode.expiresAt, new Date()),
          ),
        );
      if (rows.length === 0) {
        // Failed attempts count against the matching unconsumed code of the address,
        // so guessing is capped even though the hash hides which row it is.
        const candidates = await db
          .select({ id: portalCode.id, attempts: portalCode.attempts })
          .from(portalCode)
          .innerJoin(portalRequester, eq(portalRequester.id, portalCode.requesterId))
          .where(
            and(
              eq(portalRequester.workspaceId, portal.workspaceId),
              eq(portalRequester.email, email),
              isNull(portalCode.consumedAt),
            ),
          );
        for (const row of candidates) {
          const attempts = row.attempts + 1;
          await db
            .update(portalCode)
            .set(attempts >= 5 ? { attempts, consumedAt: new Date() } : { attempts })
            .where(eq(portalCode.id, row.id));
        }
        throw new HttpError(401, 'Wrong or expired code');
      }
      const row = rows[0];
      if (row.attempts >= 5) throw new HttpError(401, 'Wrong or expired code');
      await db.update(portalCode).set({ consumedAt: new Date() }).where(eq(portalCode.id, row.id));
      const token = randomBytes(32).toString('hex');
      await db.insert(portalSession).values({
        requesterId: row.requesterId,
        tokenHash: sha256(token),
        expiresAt: new Date(Date.now() + 30 * 24 * 3600_000),
      });
      return { token };
    },
    {
      params: slugParams,
      body: t.Object({
        email: t.String({ format: 'email', maxLength: 320 }),
        code: t.String({ minLength: 4, maxLength: 10 }),
      }),
      response: { 200: t.Object({ token: t.String() }), ...errors(400, 401, 404, 429) },
      detail: { summary: 'Trade a sign-in code for a portal session token' },
    },
  )

  .get(
    '/p/portal/:slug/requests',
    async ({ params, request }) => {
      const portal = await portalBySlug(params.slug);
      assertEnabled(portal);
      const session = await resolveSession(portal, request.headers);
      const rows = await db
        .select({
          id: portalRequest.id,
          issueId: portalRequest.issueId,
          createdAt: portalRequest.createdAt,
        })
        .from(portalRequest)
        .where(eq(portalRequest.requesterId, session.requesterId))
        .orderBy(desc(portalRequest.createdAt));
      // Titles and states come from the issue rows, read scoped by the ids above —
      // a requester only ever reaches their own (R2).
      if (rows.length === 0) return [];
      const { issue } = await import('@repo/db');
      const { inArray } = await import('drizzle-orm');
      const issues = await db
        .select({
          id: issue.id,
          title: issue.title,
          sequenceNumber: issue.sequenceNumber,
          projectId: issue.projectId,
        })
        .from(issue)
        .where(
          inArray(
            issue.id,
            rows.map((row) => row.issueId),
          ),
        );
      const projectIds = [...new Set(issues.map((row) => row.projectId))];
      const projects = projectIds.length
        ? await db.select().from(project).where(inArray(project.id, projectIds))
        : [];
      const keyOf = (projectId: number) => projects.find((row) => row.id === projectId)?.key ?? '';
      return rows.map((row) => {
        const found = issues.find((i) => i.id === row.issueId);
        return {
          id: row.id,
          issueId: row.issueId,
          identifier: found ? `${keyOf(found.projectId)}-${found.sequenceNumber}` : '',
          title: found?.title ?? '',
          createdAt: row.createdAt.toISOString(),
        };
      });
    },
    {
      params: slugParams,
      response: { 200: t.Array(t.Any()), ...errors(401, 404) },
      detail: { summary: 'List the requester’s own requests' },
    },
  )

  .post(
    '/p/portal/:slug/requests',
    async ({ params, body, request, set }) => {
      const portal = await portalBySlug(params.slug);
      assertEnabled(portal);
      if (rateLimited(`create:${clientIp(request)}`, 10))
        throw new HttpError(429, 'Too many requests');
      const session = await resolveSession(portal, request.headers);
      if (!portal.projectKey) throw new HttpError(409, 'The portal is not taking requests');
      const [keyRow] = await db.select().from(project).where(eq(project.key, portal.projectKey));
      const projectRow = keyRow ? await getProjectById(keyRow.id) : null;
      if (!projectRow) throw new HttpError(409, 'The portal is not taking requests');
      let columnId = portal.targetColumnId;
      if (columnId == null) {
        const columns = await db
          .select()
          .from(projectColumn)
          .where(eq(projectColumn.projectId, projectRow.id))
          .orderBy(projectColumn.position);
        columnId = columns[0]?.id ?? null;
      }
      if (columnId == null) throw new HttpError(409, 'The portal is not taking requests');
      const created = await createIssue(
        projectRow,
        {
          columnId,
          title: body.title,
          description: body.description,
          priority: null,
          labelIds: [],
          typeId: null,
        },
        null,
      );
      await db
        .insert(portalRequest)
        .values({ issueId: created.id, requesterId: session.requesterId });
      // The first comment records who filed it, as the forms do.
      await createComment({
        issueId: created.id,
        body: body.description || body.title,
        authorName: session.email,
      });
      set.status = 201;
      return { id: created.id };
    },
    {
      params: slugParams,
      body: t.Object({
        title: t.String({ minLength: 1, maxLength: 500 }),
        description: t.String({ maxLength: 100_000 }),
      }),
      response: { 201: t.Any(), ...errors(400, 401, 404, 409, 429) },
      detail: { summary: 'File a request, which becomes an issue' },
    },
  )

  .get(
    '/p/portal/:slug/requests/:issueId',
    async ({ params, request }) => {
      const portal = await portalBySlug(params.slug);
      assertEnabled(portal);
      const session = await resolveSession(portal, request.headers);
      const rows = await db
        .select()
        .from(portalRequest)
        .where(
          and(
            eq(portalRequest.issueId, params.issueId),
            eq(portalRequest.requesterId, session.requesterId),
          ),
        );
      if (rows.length === 0) throw new HttpError(404, 'Request not found');
      const { issue, issueActivity } = await import('@repo/db');
      const [issueRow] = await db.select().from(issue).where(eq(issue.id, params.issueId));
      if (!issueRow) throw new HttpError(404, 'Request not found');
      // Only comments the team marked visible plus the requester's own replies (R3).
      const visible = await db
        .select({ commentId: portalVisibleComment.commentId })
        .from(portalVisibleComment)
        .innerJoin(issueActivity, eq(issueActivity.id, portalVisibleComment.commentId))
        .where(eq(issueActivity.issueId, params.issueId));
      const visibleIds = new Set(visible.map((row) => row.commentId));
      const comments = await db
        .select()
        .from(issueActivity)
        .where(and(eq(issueActivity.issueId, params.issueId), eq(issueActivity.kind, 'comment')))
        .orderBy(issueActivity.createdAt);
      const mine = comments.filter(
        (row) => visibleIds.has(row.id) || row.actorName === session.email,
      );
      const [issueProject] = await db
        .select()
        .from(project)
        .where(eq(project.id, issueRow.projectId));
      return {
        identifier: `${issueProject?.key ?? ''}-${issueRow.sequenceNumber}`,
        title: issueRow.title,
        createdAt: rows[0].createdAt.toISOString(),
        comments: mine.map((row) => ({
          id: row.id,
          body: row.body,
          author: row.actorName ?? 'team',
          createdAt: row.createdAt.toISOString(),
        })),
      };
    },
    {
      params: t.Object({ slug: t.String(), issueId: t.Numeric() }),
      response: { 200: t.Any(), ...errors(401, 404) },
      detail: { summary: 'Read one request with its visible conversation' },
    },
  )

  .post(
    '/p/portal/:slug/requests/:issueId/replies',
    async ({ params, body, request, set }) => {
      const portal = await portalBySlug(params.slug);
      assertEnabled(portal);
      const session = await resolveSession(portal, request.headers);
      const rows = await db
        .select()
        .from(portalRequest)
        .where(
          and(
            eq(portalRequest.issueId, params.issueId),
            eq(portalRequest.requesterId, session.requesterId),
          ),
        );
      if (rows.length === 0) throw new HttpError(404, 'Request not found');
      await createComment({ issueId: params.issueId, body: body.body, authorName: session.email });
      set.status = 201;
      return { ok: true };
    },
    {
      params: t.Object({ slug: t.String(), issueId: t.Numeric() }),
      body: t.Object({ body: t.String({ minLength: 1, maxLength: 100_000 }) }),
      response: { 201: t.Any(), ...errors(400, 401, 404) },
      detail: { summary: 'Reply on the requester’s own request' },
    },
  );

// The team side: configure the portal, and write replies the requester can see.
// A visible reply is a normal comment whose id lands in portal_visible_comment —
// only those ever leave the app through portal routes or email (R3).
export const proPortalAdminRoutes = new Elysia({
  name: 'pro-portal-admin',
  detail: { tags: ['Workspaces'] },
})
  .use(authContext)
  .use(guards)

  .get(
    '/workspaces/:workspaceId/portal',
    async ({ standing }) => {
      const rows = await db
        .select()
        .from(workspacePortal)
        .where(eq(workspacePortal.workspaceId, standing.workspaceId));
      if (rows.length === 0) return { enabled: false, name: '', slug: null, projectKey: null };
      const row = rows[0];
      return {
        enabled: row.enabled,
        name: row.name,
        slug: row.slug,
        projectKey: row.projectKey,
        targetColumnId: row.targetColumnId,
      };
    },
    {
      workspaceManager: true,
      params: workspaceParams,
      response: { 200: t.Any(), ...errors(401, 403, 404) },
      detail: { summary: 'Read the workspace portal configuration' },
    },
  )

  .patch(
    '/workspaces/:workspaceId/portal',
    async ({ standing, body }) => {
      const rows = await db
        .select()
        .from(workspacePortal)
        .where(eq(workspacePortal.workspaceId, standing.workspaceId));
      if (rows.length === 0) {
        const slug = body.slug?.trim() || `portal-${standing.workspaceId}`;
        const [created] = await db
          .insert(workspacePortal)
          .values({
            workspaceId: standing.workspaceId,
            enabled: body.enabled ?? false,
            name: body.name ?? '',
            slug,
            projectKey: body.projectKey ?? null,
            targetColumnId: body.targetColumnId ?? null,
          })
          .onConflictDoNothing()
          .returning();
        if (!created) throw new HttpError(409, 'Slug already taken');
        return {
          enabled: created.enabled,
          name: created.name,
          slug: created.slug,
          projectKey: created.projectKey,
        };
      }
      if (body.slug && body.slug !== rows[0].slug) {
        const taken = await db
          .select()
          .from(workspacePortal)
          .where(eq(workspacePortal.slug, body.slug));
        if (taken.length > 0) throw new HttpError(409, 'Slug already taken');
      }
      const [updated] = await db
        .update(workspacePortal)
        .set({
          ...(body.enabled !== undefined ? { enabled: body.enabled } : {}),
          ...(body.name !== undefined ? { name: body.name } : {}),
          ...(body.slug ? { slug: body.slug.trim() } : {}),
          ...(body.projectKey !== undefined ? { projectKey: body.projectKey } : {}),
          ...(body.targetColumnId !== undefined ? { targetColumnId: body.targetColumnId } : {}),
          updatedAt: new Date(),
        })
        .where(eq(workspacePortal.workspaceId, standing.workspaceId))
        .returning();
      return {
        enabled: updated.enabled,
        name: updated.name,
        slug: updated.slug,
        projectKey: updated.projectKey,
      };
    },
    {
      workspaceManager: true,
      params: workspaceParams,
      body: t.Partial(
        t.Object({
          enabled: t.Boolean(),
          name: t.String({ maxLength: 200 }),
          slug: t.String({ maxLength: 128 }),
          projectKey: t.String({ maxLength: 32 }),
          targetColumnId: t.Nullable(t.Number()),
        }),
      ),
      response: { 200: t.Any(), ...errors(400, 401, 403, 404, 409) },
      detail: { summary: 'Configure the workspace portal' },
    },
  )

  .post(
    '/projects/:projectKey/portal-requests/:issueId/replies',
    async ({ user, params, body, set }) => {
      const rows = await db
        .select()
        .from(portalRequest)
        .where(eq(portalRequest.issueId, params.issueId));
      if (rows.length === 0) throw new HttpError(404, 'Not a portal request');
      const comment = await createComment({
        issueId: params.issueId,
        actorUserId: requireUser(user).id,
        body: body.body,
      });
      await db.insert(portalVisibleComment).values({ commentId: comment.id });
      // Email the requester. The comment body goes out verbatim — the author chose
      // the visible-reply action, which is the consent boundary (R3).
      const [requester] = await db
        .select()
        .from(portalRequester)
        .where(eq(portalRequester.id, rows[0].requesterId));
      if (requester) {
        const [portal] = await db
          .select()
          .from(workspacePortal)
          .where(eq(workspacePortal.workspaceId, requester.workspaceId));
        if (portal) {
          await sendPortalEmail(
            requester.email,
            `New reply on your request`,
            `${body.body}\n\nFollow your request at the portal: /p/portal/${portal.slug}`,
          );
        }
      }
      set.status = 201;
      return { id: comment.id };
    },
    {
      params: t.Object({ projectKey: t.String(), issueId: t.Numeric() }),
      permission: ['work_items', 'edit'],
      body: t.Object({ body: t.String({ minLength: 1, maxLength: 100_000 }) }),
      response: { 201: t.Any(), ...errors(400, 401, 403, 404) },
      detail: { summary: 'Reply to the requester visibly and by email' },
    },
  );
