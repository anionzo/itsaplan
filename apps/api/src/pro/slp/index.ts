import { Elysia, t } from 'elysia';
import { authContext } from '#shared/auth-context';
import { guards, requiresPermission } from '#shared/guards';
import { requireBrowserSession, requireUser } from '#shared/access';
import { isMcpRequest } from '#shared/mcp-request';
import { errorAnswer, HttpError } from '#shared/lib';
import { noContent } from '#shared/http';
import { accessErrors, commonErrors, errors } from '#shared/responses';
import { paginate } from '#shared/pagination';
import type { PermissionResource } from '#shared/permissions';
import { teamParams } from '#modules/teams/model';
import { setComputedScopeKinds } from '#modules/sync/service';
import {
  confirmSlpPairingBody,
  exchangeSlpBootstrapBody,
  patchSlpConsoleProfileBody,
  patchSlpHubBody,
  patchSlpSessionBody,
  previewSlpPairingBody,
  putSlpConsoleBody,
  slpConsoleProfileParams,
  slpEventBatchBody,
  slpHubParams,
  slpIssueSearchQuery,
  slpSessionListQuery,
  slpSessionParams,
  upsertSlpHubBody,
} from './model';
import {
  confirmPairing,
  createConsoleBootstrapToken,
  deleteConsoleProfile,
  exchangeConsoleBootstrap,
  listConsoleProfiles,
  listUserConsoles,
  previewPairing,
  putConsoleConfig,
  readConsoleConfig,
  updateConsoleProfileLabel,
} from './console';
import {
  ingestEvents,
  listHubs,
  listSessions,
  patchHub,
  patchSession,
  slpRegistryRevision,
  readHub,
  searchIssueOptions,
  sessionTree,
  upsertHub,
} from './service';

const REGISTRY = 'slp_registry' as PermissionResource;

function assertNotMcpWrite(request: Request): void {
  if (isMcpRequest(request.headers)) {
    throw new HttpError(403, 'MCP cannot write the SLP registry');
  }
}

const EVENT_BATCH_BYTES = 1024 * 1024;
const EVENTS_PATH = /^\/teams\/[^/]+\/slp\/hubs\/[^/]+\/events$/;

async function parseEventBatch(request: Request): Promise<unknown> {
  const declared = Number(request.headers.get('content-length') ?? 0);
  if (declared > EVENT_BATCH_BYTES) throw new Error('The event batch exceeds 1 MiB');
  if (!request.body) return undefined;

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > EVENT_BATCH_BYTES) {
      await reader.cancel().catch(() => undefined);
      throw new Error('The event batch exceeds 1 MiB');
    }
    chunks.push(value);
  }

  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return JSON.parse(new TextDecoder().decode(bytes));
}

setComputedScopeKinds({
  slpRegistry: { read: slpRegistryRevision },
});

export const proSlpRoutes = new Elysia({
  name: 'pro-slp',
  detail: { tags: ['SLP registry'] },
})
  .use(authContext)
  .use(guards)
  // content-length is optional, so the batch cap is enforced while the body is read.
  .onParse(({ request, contentType }) => {
    const path = new URL(request.url).pathname;
    if (contentType === 'application/json' && EVENTS_PATH.test(path))
      return parseEventBatch(request);
  })

  .put(
    '/teams/:teamId/slp/hubs/:hubId',
    async ({ params, body, apiKeyId, request }) => {
      assertNotMcpWrite(request);
      return upsertHub(Number(params.teamId), params.hubId, body, apiKeyId);
    },
    {
      params: slpHubParams,
      body: upsertSlpHubBody,
      teamPermission: [REGISTRY, 'edit'],
      response: { 200: t.Any(), ...commonErrors },
      detail: {
        summary: 'Upsert an SLP hub',
        description:
          'Create or replace the machine-owned registry fields of a hub. The first API key ' +
          'to write a hub owns its later machine writes until a browser session clears ownership.',
        ...requiresPermission([REGISTRY, 'edit']),
      },
    },
  )

  .patch(
    '/teams/:teamId/slp/hubs/:hubId',
    async ({ params, body, request }) => {
      requireBrowserSession(request, 'Hub administration requires a browser session');
      return patchHub(Number(params.teamId), params.hubId, body);
    },
    {
      params: slpHubParams,
      body: patchSlpHubBody,
      teamPermission: [REGISTRY, 'edit'],
      response: { 200: t.Any(), ...commonErrors },
      detail: {
        summary: 'Update SLP hub administration fields',
        description: 'Set or clear the Paseo link metadata, or clear API-key ownership.',
        ...requiresPermission([REGISTRY, 'edit']),
      },
    },
  )

  .post(
    '/teams/:teamId/slp/hubs/:hubId/events',
    async ({ params, body, apiKeyId, request }) => {
      assertNotMcpWrite(request);
      return ingestEvents(Number(params.teamId), params.hubId, body.events, apiKeyId);
    },
    {
      params: slpHubParams,
      body: slpEventBatchBody,
      teamPermission: [REGISTRY, 'edit'],
      response: { 200: t.Any(), ...commonErrors },
      detail: {
        summary: 'Ingest SLP session events',
        description:
          'Validate and store up to 200 event lines independently. Structurally valid batches ' +
          'answer 200 even when individual lines are rejected or duplicated.',
        ...requiresPermission([REGISTRY, 'edit']),
      },
    },
  )

  .get('/teams/:teamId/slp/hubs', ({ params }) => listHubs(Number(params.teamId)), {
    params: teamParams,
    teamPermission: [REGISTRY, 'read'],
    response: { 200: t.Any(), ...accessErrors },
    detail: {
      summary: 'List SLP hubs',
      description: 'Every hub of the team with session counts grouped by state.',
      ...requiresPermission([REGISTRY, 'read']),
    },
  })

  .get(
    '/teams/:teamId/slp/hubs/:hubId',
    ({ params }) => readHub(Number(params.teamId), params.hubId),
    {
      params: slpHubParams,
      teamPermission: [REGISTRY, 'read'],
      response: { 200: t.Any(), ...accessErrors },
      detail: {
        summary: 'Read an SLP hub',
        description:
          'One hub with projects, toolkit information, Paseo link metadata and sync health.',
        ...requiresPermission([REGISTRY, 'read']),
      },
    },
  )

  .get(
    '/teams/:teamId/slp/sessions',
    ({ params, query }) =>
      paginate(query, (window) => listSessions(Number(params.teamId), query, window)),
    {
      params: teamParams,
      query: slpSessionListQuery,
      teamPermission: [REGISTRY, 'read'],
      response: { 200: t.Any(), ...accessErrors },
      detail: {
        summary: 'List SLP sessions',
        description: 'Paged session list with hub, project, role, state, issue and search filters.',
        ...requiresPermission([REGISTRY, 'read']),
      },
    },
  )

  .get(
    '/teams/:teamId/slp/issue-options',
    ({ params, query, request }) => {
      requireBrowserSession(request, 'Issue search requires a browser session');
      return searchIssueOptions(Number(params.teamId), query.q);
    },
    {
      params: teamParams,
      query: slpIssueSearchQuery,
      teamPermission: [REGISTRY, 'edit'],
      response: { 200: t.Any(), ...commonErrors },
      detail: {
        summary: 'Search linkable issues for SLP sessions',
        description:
          'Search issue keys and titles in the team for the session-link picker. ' +
          'This is administration metadata, not the work-item list.',
        ...requiresPermission([REGISTRY, 'edit']),
      },
    },
  )

  .get(
    '/teams/:teamId/slp/hubs/:hubId/sessions/:agentId/tree',
    ({ params }) => sessionTree(Number(params.teamId), params.hubId, params.agentId),
    {
      params: slpSessionParams,
      teamPermission: [REGISTRY, 'read'],
      response: { 200: t.Any(), ...accessErrors },
      detail: {
        summary: 'Read an SLP session tree',
        description: 'The session, its ancestors root-first and a flat list of descendants.',
        ...requiresPermission([REGISTRY, 'read']),
      },
    },
  )

  .patch(
    '/teams/:teamId/slp/hubs/:hubId/sessions/:agentId',
    async ({ params, body, request }) => {
      requireBrowserSession(request, 'Session correction requires a browser session');
      return patchSession(Number(params.teamId), params.hubId, params.agentId, body);
    },
    {
      params: slpSessionParams,
      body: patchSlpSessionBody,
      teamPermission: [REGISTRY, 'edit'],
      response: { 200: t.Any(), ...commonErrors },
      detail: {
        summary: 'Correct an SLP session issue link',
        description:
          'Set or clear the linked issue. The correction locks the link unless issueLinkLocked is false.',
        ...requiresPermission([REGISTRY, 'edit']),
      },
    },
  )

  .get('/slp/consoles', ({ user }) => listUserConsoles(requireUser(user).id), {
    response: { 200: t.Any(), ...accessErrors },
    detail: {
      summary: 'List SLP consoles accessible to the signed-in user',
      description:
        'Return team console metadata across every team where the caller has slp_registry:read.',
    },
  })

  .get('/teams/:teamId/slp/console', ({ params }) => readConsoleConfig(Number(params.teamId)), {
    params: teamParams,
    teamPermission: [REGISTRY, 'read'],
    response: { 200: t.Any(), ...accessErrors },
    detail: {
      summary: 'Read the SLP console configuration',
      description: 'The configured Paseo console origin and whether embedding is enabled.',
      ...requiresPermission([REGISTRY, 'read']),
    },
  })

  .put(
    '/teams/:teamId/slp/console',
    async ({ params, body, request }) => {
      requireBrowserSession(request, 'Console configuration requires a browser session');
      return putConsoleConfig(Number(params.teamId), body);
    },
    {
      params: teamParams,
      body: putSlpConsoleBody,
      teamPermission: [REGISTRY, 'edit'],
      response: { 200: t.Any(), ...commonErrors },
      detail: {
        summary: 'Configure the SLP console',
        description:
          'Set or clear the Paseo console origin and toggle embedding or password sync. ' +
          'Machine API keys cannot write this configuration.',
        ...requiresPermission([REGISTRY, 'edit']),
      },
    },
  )

  .get(
    '/teams/:teamId/slp/console/profiles',
    ({ params, request }) => {
      requireBrowserSession(request, 'Console profiles require a browser session');
      return listConsoleProfiles(Number(params.teamId));
    },
    {
      params: teamParams,
      teamPermission: [REGISTRY, 'read'],
      response: { 200: t.Any(), ...accessErrors },
      detail: {
        summary: 'List saved SLP console profiles',
        description:
          'Return non-secret metadata and trust fingerprints for administrator-confirmed hosts.',
        ...requiresPermission([REGISTRY, 'read']),
      },
    },
  )

  .post(
    '/teams/:teamId/slp/console/pairing/preview',
    ({ body, request }) => {
      requireBrowserSession(request, 'Pairing administration requires a browser session');
      return previewPairing(body.pairingLink);
    },
    {
      params: teamParams,
      body: previewSlpPairingBody,
      teamPermission: [REGISTRY, 'edit'],
      response: { 200: t.Any(), ...commonErrors },
      detail: {
        summary: 'Preview a Paseo pairing link',
        description:
          'Parse a Paseo pairing link and compute its trust fingerprint without persisting it.',
        ...requiresPermission([REGISTRY, 'edit']),
      },
    },
  )

  .post(
    '/teams/:teamId/slp/console/pairing/confirm',
    ({ params, body, user, request }) => {
      requireBrowserSession(request, 'Pairing administration requires a browser session');
      return confirmPairing(Number(params.teamId), requireUser(user).id, body);
    },
    {
      params: teamParams,
      body: confirmSlpPairingBody,
      teamPermission: [REGISTRY, 'edit'],
      response: { 200: t.Any(), ...commonErrors },
      detail: {
        summary: 'Confirm and save a Paseo console profile',
        description:
          'Verify the echoed trust fingerprint, encrypt the parsed host profile (and optional ' +
          'password when enabled) at rest, and discard the raw pairing offer.',
        ...requiresPermission([REGISTRY, 'edit']),
      },
    },
  )

  .patch(
    '/teams/:teamId/slp/console/profiles/:profileId',
    ({ params, body, request }) => {
      requireBrowserSession(request, 'Pairing administration requires a browser session');
      return updateConsoleProfileLabel(Number(params.teamId), params.profileId, body.label);
    },
    {
      params: slpConsoleProfileParams,
      body: patchSlpConsoleProfileBody,
      teamPermission: [REGISTRY, 'edit'],
      response: { 200: t.Any(), ...commonErrors },
      detail: {
        summary: 'Rename a Paseo console profile',
        description:
          'Update or clear the display label for a saved Paseo console host without altering its trust pin.',
        ...requiresPermission([REGISTRY, 'edit']),
      },
    },
  )

  .delete(
    '/teams/:teamId/slp/console/profiles/:profileId',
    async ({ params, request }) => {
      requireBrowserSession(request, 'Pairing administration requires a browser session');
      await deleteConsoleProfile(Number(params.teamId), params.profileId);
      return noContent();
    },
    {
      params: slpConsoleProfileParams,
      teamPermission: [REGISTRY, 'edit'],
      response: { 204: t.Void(), ...commonErrors },
      detail: {
        summary: 'Delete an SLP console profile',
        description: 'Remove a saved Paseo console host profile from this team.',
        ...requiresPermission([REGISTRY, 'edit']),
      },
    },
  )

  .post(
    '/teams/:teamId/slp/console/bootstrap',
    async ({ params, user, request, set }) => {
      requireBrowserSession(request, 'Console bootstrap requires a browser session');
      set.headers['cache-control'] = 'no-store';
      return createConsoleBootstrapToken(Number(params.teamId), requireUser(user).id);
    },
    {
      params: teamParams,
      teamPermission: [REGISTRY, 'edit'],
      response: { 200: t.Any(), ...commonErrors },
      detail: {
        summary: 'Create a single-use SLP console bootstrap token',
        description:
          'Issue a 60-second single-use token for the embedded Paseo bootstrap page. ' +
          'Requires a browser session with slp_registry:edit.',
        ...requiresPermission([REGISTRY, 'edit']),
      },
    },
  );

const bootstrapExchangeAttempts = new Map<string, number[]>();

function isBootstrapRateLimited(ip: string): boolean {
  const now = Date.now();
  const windowMs = 60_000;
  if (bootstrapExchangeAttempts.size > 1000) {
    for (const [key, list] of bootstrapExchangeAttempts) {
      if (list.every((at) => now - at >= windowMs)) {
        bootstrapExchangeAttempts.delete(key);
      }
    }
  }
  const stamps = (bootstrapExchangeAttempts.get(ip) ?? []).filter((at) => now - at < windowMs);
  if (stamps.length >= 60) {
    bootstrapExchangeAttempts.set(ip, stamps);
    return true;
  }
  stamps.push(now);
  bootstrapExchangeAttempts.set(ip, stamps);
  return false;
}

export const proSlpConsolePublicRoutes = new Elysia({
  name: 'pro-slp-console-public',
  detail: { tags: ['SLP registry'] },
})
  .onError(({ code, error, set }) => {
    const answer = errorAnswer(code, error);
    set.status = answer.status;
    set.headers['cache-control'] = 'no-store';
    return answer.body;
  })
  .post(
    '/slp-console/bootstrap/exchange',
    async ({ body, request, set }) => {
      set.headers['cache-control'] = 'no-store';
      const ip =
        request.headers.get('cf-connecting-ip')?.trim() ||
        request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
        'unknown';
      if (isBootstrapRateLimited(ip)) {
        throw new HttpError(429, 'Too many bootstrap exchange attempts');
      }
      return exchangeConsoleBootstrap(body);
    },
    {
      body: exchangeSlpBootstrapBody,
      response: { 200: t.Any(), ...errors(400, 401, 403, 429) },
      detail: {
        summary: 'Exchange a single-use console bootstrap token',
        description:
          'Consume a short-lived single-use token and return matching Paseo host profiles ' +
          'plus any trust-pin conflicts.',
      },
    },
  );
