import { randomBytes } from 'node:crypto';
import { resolveTxt } from 'node:dns/promises';
import { Elysia, t } from 'elysia';
import { db, team } from '@repo/db';
import { emailDomainAllowed } from '@repo/auth';
import { and, eq } from 'drizzle-orm';
import { pgTable, serial, integer, text, timestamp } from 'drizzle-orm/pg-core';
import { HttpError } from '#shared/lib';
import { authContext } from '#shared/auth-context';
import { guards } from '#shared/guards';
import { noContent } from '#shared/http';
import { errors } from '#shared/responses';
import { workspaceParams } from '#modules/workspaces/model';
import { setInviteEmailPolicy } from '#modules/invites/email-policy';
import { setScimEmailPolicy } from '#modules/scim/email-policy';

// The fork's own table, created by its own migrations folder (BUILD_MIGRATIONS_DIR)
// rather than the core schema: a domain a workspace restricts its invites and SCIM
// provisioning to, verified by a DNS TXT record before it may feed SSO later.
export const workspaceEmailDomain = pgTable('workspace_email_domain', {
  id: serial('id').primaryKey(),
  workspaceId: integer('workspace_id').notNull(),
  domain: text('domain').notNull(),
  verifiedAt: timestamp('verified_at', { withTimezone: true }),
  verificationToken: text('verification_token').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

const DOMAIN_SHAPE = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;

function normalizeDomain(raw: string): string {
  const domain = raw.trim().toLowerCase();
  if (!DOMAIN_SHAPE.test(domain) || domain.length > 253) {
    throw new HttpError(400, 'Not a domain name');
  }
  return domain;
}

function toDto(row: typeof workspaceEmailDomain.$inferSelect) {
  return {
    id: row.id,
    domain: row.domain,
    verified: row.verifiedAt !== null,
    verificationToken: row.verificationToken,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function listEmailDomains(workspaceId: number) {
  const rows = await db
    .select()
    .from(workspaceEmailDomain)
    .where(eq(workspaceEmailDomain.workspaceId, workspaceId));
  return rows.map(toDto);
}

async function domainListFor(workspaceId: number): Promise<string[]> {
  const rows = await db
    .select({ domain: workspaceEmailDomain.domain })
    .from(workspaceEmailDomain)
    .where(eq(workspaceEmailDomain.workspaceId, workspaceId));
  return rows.map((row) => row.domain);
}

// The email policies of the build. A workspace with no domains of its own keeps the
// instance behavior exactly; one with a list restricts to it — and, mirroring the
// instance list, only people without an account yet: members keep their access.
export function installEmailDomainPolicies(): void {
  setScimEmailPolicy(async (workspaceId, email) => {
    if (workspaceId == null) return true;
    const domains = await domainListFor(workspaceId);
    if (domains.length === 0) return true;
    return emailDomainAllowed(email, domains);
  });

  setInviteEmailPolicy(async (teamId, email, hasAccount) => {
    if (hasAccount) return true;
    const teams = await db
      .select({ workspaceId: team.workspaceId })
      .from(team)
      .where(eq(team.id, teamId));
    if (teams.length === 0) return false;
    const domains = await domainListFor(teams[0].workspaceId);
    if (domains.length === 0) {
      const { registrationEmailAllowed } = await import('@repo/auth');
      return registrationEmailAllowed(email);
    }
    return emailDomainAllowed(email, domains);
  });
  // Registration itself receives no workspace context at the seam, so a sign-up is
  // governed by the instance list alone; the workspace list gates the invite and
  // provisioning paths that lead one to the workspace.
}

const domainParams = t.Object({
  workspaceId: t.Numeric(),
  domainId: t.Numeric(),
});

export const proEmailDomainRoutes = new Elysia({
  name: 'pro-email-domains',
  detail: { tags: ['Workspaces'] },
})
  .use(authContext)
  .use(guards)

  .get(
    '/workspaces/:workspaceId/email-domains',
    async ({ standing }) => listEmailDomains(standing.workspaceId),
    {
      workspaceOwner: true,
      params: workspaceParams,
      response: { 200: t.Array(t.Any()), ...errors(401, 403, 404) },
      detail: {
        summary: 'List the workspace email domains',
        description: 'The domains invites and SCIM provisioning of the workspace restrict to.',
      },
    },
  )

  .post(
    '/workspaces/:workspaceId/email-domains',
    async ({ standing, body, set }) => {
      const domain = normalizeDomain(body.domain);
      const rows = await db
        .insert(workspaceEmailDomain)
        .values({
          workspaceId: standing.workspaceId,
          domain,
          verificationToken: randomBytes(16).toString('hex'),
        })
        .onConflictDoNothing()
        .returning();
      if (rows.length === 0) throw new HttpError(409, 'Domain already listed');
      set.status = 201;
      return toDto(rows[0]);
    },
    {
      workspaceOwner: true,
      params: workspaceParams,
      body: t.Object({ domain: t.String({ maxLength: 253 }) }),
      response: { 201: t.Any(), ...errors(400, 401, 403, 404, 409) },
      detail: {
        summary: 'Add an email domain',
        description:
          'Restrict invites and SCIM provisioning of the workspace to the domain once the list ' +
          'is non-empty. People who already hold an account keep their access.',
      },
    },
  )

  .delete(
    '/workspaces/:workspaceId/email-domains/:domainId',
    async ({ standing, params }) => {
      const existing = await db
        .select()
        .from(workspaceEmailDomain)
        .where(
          and(
            eq(workspaceEmailDomain.id, params.domainId),
            eq(workspaceEmailDomain.workspaceId, standing.workspaceId),
          ),
        );
      if (existing.length === 0) throw new HttpError(404, 'Domain not found');
      const { assertNoSsoProviderDependsOn } = await import('./sso');
      await assertNoSsoProviderDependsOn(standing.workspaceId, existing[0].domain);
      await db.delete(workspaceEmailDomain).where(eq(workspaceEmailDomain.id, params.domainId));
      return noContent();
    },
    {
      workspaceOwner: true,
      params: domainParams,
      response: { 204: t.Void(), ...errors(401, 403, 404) },
      detail: {
        summary: 'Remove an email domain',
        description: 'Stop the domain restricting future grants. Existing members keep access.',
      },
    },
  )

  .post(
    '/workspaces/:workspaceId/email-domains/:domainId/verify',
    async ({ standing, params }) => {
      const rows = await db
        .select()
        .from(workspaceEmailDomain)
        .where(
          and(
            eq(workspaceEmailDomain.id, params.domainId),
            eq(workspaceEmailDomain.workspaceId, standing.workspaceId),
          ),
        );
      const row = rows[0];
      if (!row) throw new HttpError(404, 'Domain not found');
      if (row.verifiedAt) return toDto(row);
      let found = false;
      try {
        const records = await resolveTxt(row.domain);
        found = records.some(
          (chunks) => chunks.join('') === `itsaplan-verify=${row.verificationToken}`,
        );
      } catch {
        found = false;
      }
      if (!found) {
        throw new HttpError(
          400,
          `DNS TXT record itsaplan-verify=${row.verificationToken} not found at ${row.domain}`,
        );
      }
      const updated = await db
        .update(workspaceEmailDomain)
        .set({ verifiedAt: new Date() })
        .where(eq(workspaceEmailDomain.id, row.id))
        .returning();
      return toDto(updated[0]);
    },
    {
      workspaceOwner: true,
      params: domainParams,
      response: { 200: t.Any(), ...errors(400, 401, 403, 404) },
      detail: {
        summary: 'Verify an email domain',
        description:
          'Prove control of the domain with a DNS TXT record itsaplan-verify=<token>. ' +
          'A verified domain may feed workspace single sign-on.',
      },
    },
  );
