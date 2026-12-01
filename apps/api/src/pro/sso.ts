import { Elysia, t } from 'elysia';
import { db, ssoProvider } from '@repo/db';
import { auth } from '@repo/auth';
import { and, eq } from 'drizzle-orm';
import { HttpError } from '#shared/lib';
import { authContext } from '#shared/auth-context';
import { guards } from '#shared/guards';
import { noContent } from '#shared/http';
import { errors } from '#shared/responses';
import { workspaceParams } from '#modules/workspaces/model';
import { workspaceEmailDomain } from './email-domains';

// Workspace single sign-on on top of @better-auth/sso. The plugin resolves the sign-in
// round trip itself (/api/auth/sign-in/sso by email domain, callback under /sso/); these
// routes own registration, because a provider may only ever claim a domain the workspace
// verified over DNS — the client-facing mutation endpoints sit in disabledPaths and every
// write funnels through here. The workspace id is stored in the provider's organizationId.
const providerParams = t.Object({
  workspaceId: t.Numeric(),
  providerId: t.String(),
});

const ssoBody = t.Object({
  domain: t.String({ maxLength: 253 }),
  providerId: t.Optional(t.String({ maxLength: 128 })),
  oidcConfig: t.Optional(t.Record(t.String(), t.Any())),
  samlConfig: t.Optional(t.Record(t.String(), t.Any())),
});

function toDto(row: typeof ssoProvider.$inferSelect) {
  let type = 'oidc';
  try {
    type = row.samlConfig ? 'saml' : 'oidc';
  } catch {
    // a broken row still lists
  }
  return {
    providerId: row.providerId,
    domain: row.domain,
    type,
    issuer: row.issuer,
    domainVerified: row.domainVerified === true,
    createdAt: row.createdAt.toISOString(),
  };
}

async function workspaceProviders(workspaceId: number) {
  const rows = await db
    .select()
    .from(ssoProvider)
    .where(eq(ssoProvider.organizationId, String(workspaceId)));
  return rows.map(toDto);
}

// The plugin's validator knows the SAML/OIDC shapes; its APIError carries the
// validation message. Surface it as a 400 instead of an unhandled 500.
async function callSso<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (error) {
    // better-auth is not a direct dependency of this app, so the class cannot be
    // imported for instanceof — its errors carry statusCode and a body with a message.
    const apiError = error as { statusCode?: number; body?: { message?: string } };
    if (typeof apiError?.statusCode === 'number' && apiError.statusCode < 500) {
      throw new HttpError(400, apiError.body?.message ?? 'Invalid provider configuration');
    }
    throw error;
  }
}

async function assertVerifiedDomain(workspaceId: number, domain: string): Promise<void> {
  const rows = await db
    .select({ verifiedAt: workspaceEmailDomain.verifiedAt })
    .from(workspaceEmailDomain)
    .where(
      and(
        eq(workspaceEmailDomain.workspaceId, workspaceId),
        eq(workspaceEmailDomain.domain, domain.trim().toLowerCase()),
      ),
    );
  if (rows.length === 0) {
    throw new HttpError(400, 'The domain is not listed in the workspace email domains');
  }
  if (rows[0].verifiedAt === null) {
    throw new HttpError(400, 'The domain is not verified yet');
  }
}

async function ownProvider(
  workspaceId: number,
  providerId: string,
): Promise<typeof ssoProvider.$inferSelect> {
  const rows = await db
    .select()
    .from(ssoProvider)
    .where(
      and(
        eq(ssoProvider.providerId, providerId),
        eq(ssoProvider.organizationId, String(workspaceId)),
      ),
    );
  if (rows.length === 0) throw new HttpError(404, 'Provider not found');
  return rows[0];
}

export const proSsoRoutes = new Elysia({
  name: 'pro-sso',
  detail: { tags: ['Workspaces'] },
})
  .use(authContext)
  .use(guards)

  .get(
    '/workspaces/:workspaceId/sso/providers',
    async ({ standing }) => workspaceProviders(standing.workspaceId),
    {
      workspaceOwner: true,
      params: workspaceParams,
      response: { 200: t.Array(t.Any()), ...errors(401, 403, 404) },
      detail: {
        summary: 'List the workspace SSO providers',
        description: 'SAML and OIDC connections members of the workspace domain sign in through.',
      },
    },
  )

  .post(
    '/workspaces/:workspaceId/sso/providers',
    async ({ standing, body, set, request }) => {
      const domain = body.domain.trim().toLowerCase();
      await assertVerifiedDomain(standing.workspaceId, domain);
      if (!body.oidcConfig && !body.samlConfig) {
        throw new HttpError(400, 'Pass oidcConfig or samlConfig');
      }
      const issuer =
        ((body.oidcConfig as Record<string, unknown> | undefined)?.issuer as string | undefined) ??
        ((body.samlConfig as Record<string, unknown> | undefined)?.issuer as string | undefined) ??
        `https://${domain}`;
      const result = await callSso(() =>
        auth.api.registerSSOProvider({
          body: {
            ...body,
            domain,
            issuer,
            providerId:
              body.providerId ?? `ws${standing.workspaceId}-${domain.replace(/[^a-z0-9]+/g, '-')}`,
            // organizationId stays out of the body on purpose: the plugin resolves it
            // against the organization plugin's member table, which this build does not
            // carry. The workspace linkage is written directly below.
          } as never,
          headers: request.headers,
        }),
      );
      // Registration stores what the caller may claim; the two facts this route is the
      // authority on — the workspace linkage and the already-DNS-verified domain — are
      // written here, so a client cannot inject either through the open registration body.
      const rows = await db
        .update(ssoProvider)
        .set({ organizationId: String(standing.workspaceId), domainVerified: true })
        .where(eq(ssoProvider.providerId, result.providerId))
        .returning();
      set.status = 201;
      return toDto(rows[0]);
    },
    {
      workspaceOwner: true,
      params: workspaceParams,
      body: ssoBody,
      response: { 201: t.Any(), ...errors(400, 401, 403, 404, 409) },
      detail: {
        summary: 'Register an SSO provider',
        description:
          'Connect a SAML or OIDC identity provider for a verified email domain of the workspace.',
      },
    },
  )

  .patch(
    '/workspaces/:workspaceId/sso/providers/:providerId',
    async ({ standing, params, body, request }) => {
      await ownProvider(standing.workspaceId, params.providerId);
      if (body.domain) await assertVerifiedDomain(standing.workspaceId, body.domain);
      await callSso(() =>
        auth.api.updateSSOProvider({
          body: { providerId: params.providerId, ...body } as never,
          headers: request.headers,
        }),
      );
      // Re-assert the ownership fields: an update must never re-link the provider or
      // clear the verification this route chain established.
      await db
        .update(ssoProvider)
        .set({ organizationId: String(standing.workspaceId), domainVerified: true })
        .where(eq(ssoProvider.providerId, params.providerId));
      const rows = await db
        .select()
        .from(ssoProvider)
        .where(eq(ssoProvider.providerId, params.providerId));
      return toDto(rows[0]);
    },
    {
      workspaceOwner: true,
      params: providerParams,
      body: t.Partial(ssoBody),
      response: { 200: t.Any(), ...errors(400, 401, 403, 404) },
      detail: {
        summary: 'Update an SSO provider',
        description: 'Replace the IdP configuration of a workspace connection.',
      },
    },
  )

  .delete(
    '/workspaces/:workspaceId/sso/providers/:providerId',
    async ({ standing, params, request }) => {
      await ownProvider(standing.workspaceId, params.providerId);
      await callSso(() =>
        auth.api.deleteSSOProvider({
          body: { providerId: params.providerId } as never,
          headers: request.headers,
        }),
      );
      return noContent();
    },
    {
      workspaceOwner: true,
      params: providerParams,
      response: { 204: t.Void(), ...errors(401, 403, 404) },
      detail: {
        summary: 'Delete an SSO provider',
        description: 'Disconnect the identity provider. Existing sessions are unaffected.',
      },
    },
  );

// The domains a verified provider claims, across every workspace. The sign-in gate and
// the invite policy read it — exported for those seams, not a route.
export async function ssoClaimedDomains(): Promise<string[]> {
  const rows = await db
    .selectDistinct({ domain: ssoProvider.domain })
    .from(ssoProvider)
    .where(eq(ssoProvider.domainVerified, true));
  return rows.map((row) => row.domain);
}

// R4: a verified domain feeding a provider cannot be removed while the provider lives.
// The email-domains delete route calls this before it deletes.
export async function assertNoSsoProviderDependsOn(
  workspaceId: number,
  domain: string,
): Promise<void> {
  const rows = await db
    .select({ providerId: ssoProvider.providerId })
    .from(ssoProvider)
    .where(
      and(eq(ssoProvider.organizationId, String(workspaceId)), eq(ssoProvider.domain, domain)),
    );
  if (rows.length > 0) {
    throw new HttpError(409, 'An SSO provider uses this domain. Delete or re-link it first.');
  }
}
