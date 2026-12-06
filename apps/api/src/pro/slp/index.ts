import { Elysia, t } from 'elysia';
import { authContext } from '#shared/auth-context';
import { guards, requiresPermission } from '#shared/guards';
import { requireBrowserSession } from '#shared/access';
import { isMcpRequest } from '#shared/mcp-request';
import { HttpError } from '#shared/lib';
import { accessErrors, commonErrors } from '#shared/responses';
import { paginate } from '#shared/pagination';
import type { PermissionResource } from '#shared/permissions';
import { teamParams } from '#modules/teams/model';
import { setComputedScopeKinds } from '#modules/sync/service';
import {
  patchSlpHubBody,
  patchSlpSessionBody,
  slpEventBatchBody,
  slpHubParams,
  slpIssueSearchQuery,
  slpSessionListQuery,
  slpSessionParams,
  putSlpConsoleBody,
  upsertSlpHubBody,
} from './model';
import { putConsoleConfig, readConsoleConfig } from './console';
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
          'Set or clear the Paseo console origin and toggle embedding. The origin is team ' +
          'configuration: machine API keys cannot write it.',
        ...requiresPermission([REGISTRY, 'edit']),
      },
    },
  );
