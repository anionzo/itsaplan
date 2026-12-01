import { Elysia, t } from 'elysia';
import { z } from 'zod';
import { db, agentTool, integrationCredential } from '@repo/db';
import { and, eq, inArray } from 'drizzle-orm';
import { pgTable, serial, integer, text, timestamp, jsonb } from 'drizzle-orm/pg-core';
import { pinnedFetch } from '@repo/net';
import { setExtraIntegrations, type Integration } from '@repo/agent-tools';
import { HttpError } from '#shared/lib';
import { authContext } from '#shared/auth-context';
import { guards } from '#shared/guards';
import { noContent } from '#shared/http';
import { errors } from '#shared/responses';
import { teamParams } from '#modules/teams/model';
import { setToolSource, type SourceTool } from '#modules/agents/tools/extension';

// A team's own HTTP tools: a title, a connection credential (the service's base URL
// and key) and a path template with parameters. An agent calls one like a catalog
// tool; the fixed parameters and the credential never reach the model. The core
// create route rejects non-catalog keys by design, so these rows are written here —
// one agent_tool row the core lists, enables and deletes as any other, plus the
// definition this file keys on it.
export const httpTool = pgTable('http_tool', {
  id: serial('id').primaryKey(),
  agentToolId: integer('agent_tool_id').notNull(),
  label: text('label').notNull(),
  description: text('description').notNull().default(''),
  method: text('method').notNull(),
  path: text('path').notNull(),
  staticHeaders: jsonb('static_headers').notNull().default({}),
  params: jsonb('params').notNull().default([]),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export interface HttpToolParam {
  name: string;
  location: 'query' | 'body' | 'path';
  // A fixed parameter is merged into every call with its value; the model never sees
  // it — not in the input schema, the description or an error message. Anything else
  // is the model's to fill: required in the path, optional in query and body.
  fixed: boolean;
  value?: string;
}

// The one service integration every HTTP connection is a credential of: a base URL
// and an optional key sent verbatim as the auth header. A service with another auth
// style (a key in the query, basic auth) is not expressible yet.
const httpIntegration: Integration = {
  key: 'http',
  label: 'HTTP service',
  description: 'A base URL and a key a team’s own HTTP tools send requests to.',
  kind: 'service',
  credentialSchema: [
    {
      key: 'baseUrl',
      label: 'Base URL',
      type: 'url',
      required: true,
      placeholder: 'https://api.example.com',
    },
    {
      key: 'authHeader',
      label: 'Auth header',
      type: 'string',
      required: false,
      placeholder: 'Authorization',
      help: 'The header the key is sent in, verbatim. Defaults to Authorization.',
    },
    {
      key: 'apiKey',
      label: 'API key',
      type: 'secret',
      required: false,
      placeholder: 'Bearer abc123',
    },
  ],
  tools: [],
};

// The name the model calls the tool by, from its label: the part of the tool key
// after `http:`.
export function slugify(label: string): string {
  const slug = label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/_{2,}/g, '_');
  const named = slug || 'http_tool';
  return /^[0-9]/.test(named) ? `t_${named}` : named;
}

function inputSchemaOf(params: HttpToolParam[]): z.ZodType {
  const shape: Record<string, z.ZodType> = {};
  for (const param of params) {
    if (param.fixed) continue;
    shape[param.name] = param.location === 'path' ? z.string() : z.string().optional();
  }
  return z.object(shape);
}

function interpolate(path: string, values: Record<string, string>): string {
  return path.replace(/\{([a-zA-Z0-9_]+)\}/g, (whole, name) =>
    name in values ? encodeURIComponent(values[name]) : whole,
  );
}

const METHODS_WITH_BODY = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

// Executes the request the definition describes. The response is the tool's answer,
// redirects included: pinnedFetch never follows one, so a 3xx reaches the model as
// it is. Private addresses follow the instance policy — SSRF_ALLOWED_HOSTS names the
// internal hosts an operator trusts, which a self-hosted team calling its own
// services needs.
async function executeHttpTool(
  definition: typeof httpTool.$inferSelect,
  input: Record<string, unknown>,
  credential: Record<string, string | number | boolean>,
): Promise<unknown> {
  const baseUrl = typeof credential.baseUrl === 'string' ? credential.baseUrl : null;
  if (!baseUrl) {
    return { error: 'The connection credential is missing its base URL', supported: false };
  }
  const params = (definition.params as HttpToolParam[]) ?? [];
  const fixed: Record<string, string> = {};
  for (const param of params) {
    if (param.fixed && param.value != null) fixed[param.name] = param.value;
  }
  const filled: Record<string, string> = {};
  for (const param of params) {
    if (param.fixed) continue;
    const value = input[param.name];
    if (value != null) filled[param.name] = String(value);
  }
  const merged = { ...filled, ...fixed };
  const path = interpolate(definition.path, merged);
  const url = new URL(path, baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`);
  const body: Record<string, string> = {};
  for (const param of params) {
    const value = merged[param.name];
    if (value == null) continue;
    if (param.location === 'query') url.searchParams.set(param.name, value);
    if (param.location === 'body') body[param.name] = value;
  }
  const headers: Record<string, string> = {
    ...(definition.staticHeaders as Record<string, string>),
  };
  if (typeof credential.apiKey === 'string' && credential.apiKey) {
    const header =
      typeof credential.authHeader === 'string' && credential.authHeader
        ? credential.authHeader
        : 'Authorization';
    headers[header] = credential.apiKey;
  }
  const method = definition.method.toUpperCase();
  const hasBody = METHODS_WITH_BODY.has(method) && Object.keys(body).length > 0;
  if (hasBody && !Object.keys(headers).some((name) => name.toLowerCase() === 'content-type')) {
    headers['content-type'] = 'application/json';
  }
  const response = await pinnedFetch(url.toString(), {
    method,
    headers,
    ...(hasBody ? { body: JSON.stringify(body) } : {}),
    timeoutMs: 30_000,
    maxBytes: 1024 * 1024,
  });
  const text = await response.text();
  let data: unknown = text;
  try {
    data = JSON.parse(text);
  } catch {
    // A non-JSON answer reaches the model as text.
  }
  return { status: response.status, data };
}

function definitionToSourceTool(
  definition: typeof httpTool.$inferSelect,
  hasCredential: boolean,
): SourceTool {
  const params = (definition.params as HttpToolParam[]) ?? [];
  return {
    name: slugify(definition.label),
    label: definition.label,
    description: definition.description,
    // A tool whose connection is gone stays listed; no agent gets it.
    supported: hasCredential,
    inputSchema: inputSchemaOf(params),
    execute: (input, call) => executeHttpTool(definition, input, call.credential),
  };
}

export function installHttpTools(): void {
  setExtraIntegrations([httpIntegration]);
  setToolSource({
    key: 'http',
    tools: async (_teamId, rows) => {
      const ids = rows.map((row) => row.id);
      if (ids.length === 0) return new Map();
      const definitions = await db
        .select()
        .from(httpTool)
        .where(inArray(httpTool.agentToolId, ids));
      const byToolId = new Map(definitions.map((row) => [row.agentToolId, row]));
      const result = new Map<number, SourceTool>();
      const configured = await db
        .select({ id: agentTool.id, credentialId: agentTool.credentialId })
        .from(agentTool)
        .where(inArray(agentTool.id, ids));
      for (const row of configured) {
        const definition = byToolId.get(row.id);
        if (!definition) continue;
        result.set(row.id, definitionToSourceTool(definition, row.credentialId != null));
      }
      return result;
    },
    search: async (teamId, text) => {
      const definitions = await db
        .select()
        .from(httpTool)
        .innerJoin(agentTool, eq(agentTool.id, httpTool.agentToolId))
        .where(eq(agentTool.teamId, teamId));
      const term = text.toLowerCase();
      return definitions
        .filter(
          (row) =>
            row.http_tool.label.toLowerCase().includes(term) ||
            row.http_tool.description.toLowerCase().includes(term),
        )
        .map((row) => row.agent_tool.toolKey);
    },
  });
}

function validateParams(params: HttpToolParam[]): void {
  const names = new Set<string>();
  for (const param of params) {
    if (!/^[a-zA-Z0-9_]+$/.test(param.name)) {
      throw new HttpError(400, `Bad parameter name: ${param.name}`);
    }
    if (names.has(param.name)) throw new HttpError(400, `Duplicate parameter: ${param.name}`);
    names.add(param.name);
    if (param.fixed && param.value == null) {
      throw new HttpError(400, `Fixed parameter ${param.name} needs its value`);
    }
  }
}

async function assertCredential(teamId: number, credentialId: number): Promise<void> {
  const rows = await db
    .select({ id: integrationCredential.id, key: integrationCredential.integrationKey })
    .from(integrationCredential)
    .where(
      and(eq(integrationCredential.id, credentialId), eq(integrationCredential.teamId, teamId)),
    );
  if (rows.length === 0) throw new HttpError(400, 'Credential not found');
  if (rows[0].key !== 'http') {
    throw new HttpError(400, 'An HTTP tool needs an HTTP service credential');
  }
}

function definitionDto(
  toolRow: { id: number; toolKey: string; credentialId: number | null },
  definition: typeof httpTool.$inferSelect,
) {
  return {
    id: toolRow.id,
    toolKey: toolRow.toolKey,
    credentialId: toolRow.credentialId,
    label: definition.label,
    description: definition.description,
    method: definition.method,
    path: definition.path,
    staticHeaders: definition.staticHeaders,
    params: definition.params,
    createdAt: definition.createdAt.toISOString(),
  };
}

async function readDefinition(id: number, teamId: number) {
  const rows = await db
    .select()
    .from(httpTool)
    .innerJoin(agentTool, eq(agentTool.id, httpTool.agentToolId))
    .where(and(eq(agentTool.id, id), eq(agentTool.teamId, teamId)));
  return rows[0] ?? null;
}

const paramSchema = t.Object({
  name: t.String({ minLength: 1, maxLength: 64 }),
  location: t.Union([t.Literal('query'), t.Literal('body'), t.Literal('path')]),
  fixed: t.Boolean(),
  value: t.Optional(t.String({ maxLength: 4000 })),
});

const methodSchema = t.Union([
  t.Literal('GET'),
  t.Literal('POST'),
  t.Literal('PUT'),
  t.Literal('PATCH'),
  t.Literal('DELETE'),
]);

const toolParams = t.Object({
  teamId: t.Numeric(),
  toolId: t.Numeric(),
});

export const proHttpToolRoutes = new Elysia({
  name: 'pro-http-tools',
  detail: { tags: ['Agent Tools'] },
})
  .use(authContext)
  .use(guards)

  .get(
    '/teams/:teamId/http-tools',
    async ({ params }) => {
      const rows = await db
        .select()
        .from(httpTool)
        .innerJoin(agentTool, eq(agentTool.id, httpTool.agentToolId))
        .where(eq(agentTool.teamId, params.teamId));
      return rows.map((row) => definitionDto(row.agent_tool, row.http_tool));
    },
    {
      teamPermission: ['agent_tools', 'read'],
      params: teamParams,
      response: { 200: t.Array(t.Any()), ...errors(401, 403, 404) },
      detail: {
        summary: 'List the team HTTP tools',
        description: "The team's own HTTP request tools, definitions included.",
      },
    },
  )

  .post(
    '/teams/:teamId/http-tools',
    async ({ params, body, set }) => {
      validateParams(body.params);
      if (body.credentialId != null) await assertCredential(params.teamId, body.credentialId);
      const slug = slugify(body.label);
      const clash = await db
        .select({ id: agentTool.id })
        .from(agentTool)
        .where(and(eq(agentTool.teamId, params.teamId), eq(agentTool.toolKey, `http:${slug}`)));
      if (clash.length > 0) throw new HttpError(409, 'A tool with this name exists');
      const created = await db.transaction(async (tx) => {
        const [toolRow] = await tx
          .insert(agentTool)
          .values({
            teamId: params.teamId,
            toolKey: `http:${slug}`,
            credentialId: body.credentialId ?? null,
          })
          .returning();
        const [definition] = await tx
          .insert(httpTool)
          .values({
            agentToolId: toolRow.id,
            label: body.label,
            description: body.description ?? '',
            method: body.method,
            path: body.path,
            staticHeaders: body.staticHeaders ?? {},
            params: body.params,
          })
          .returning();
        return { toolRow, definition };
      });
      set.status = 201;
      return definitionDto(created.toolRow, created.definition);
    },
    {
      teamPermission: ['agent_tools', 'create'],
      params: teamParams,
      body: t.Object({
        label: t.String({ minLength: 1, maxLength: 120 }),
        description: t.Optional(t.String({ maxLength: 2000 })),
        method: methodSchema,
        path: t.String({ minLength: 1, maxLength: 2000 }),
        credentialId: t.Optional(t.Numeric()),
        staticHeaders: t.Optional(t.Record(t.String(), t.String())),
        params: t.Array(paramSchema, { maxItems: 64 }),
      }),
      response: { 201: t.Any(), ...errors(400, 401, 403, 404, 409) },
      detail: {
        summary: 'Create an HTTP tool',
        description:
          'Define a team HTTP tool: a connection credential, a path template with {param} ' +
          'placeholders and parameters. Fixed parameters are merged into every call and never ' +
          'shown to the agent.',
      },
    },
  )

  .patch(
    '/teams/:teamId/http-tools/:toolId',
    async ({ params, body }) => {
      const existing = await readDefinition(params.toolId, params.teamId);
      if (!existing) throw new HttpError(404, 'Tool not found');
      if (body.params) validateParams(body.params);
      if (body.credentialId != null) await assertCredential(params.teamId, body.credentialId);
      await db.transaction(async (tx) => {
        await tx
          .update(httpTool)
          .set({
            ...(body.label != null ? { label: body.label } : {}),
            ...(body.description != null ? { description: body.description } : {}),
            ...(body.method != null ? { method: body.method } : {}),
            ...(body.path != null ? { path: body.path } : {}),
            ...(body.staticHeaders != null ? { staticHeaders: body.staticHeaders } : {}),
            ...(body.params != null ? { params: body.params } : {}),
            updatedAt: new Date(),
          })
          .where(eq(httpTool.id, existing.http_tool.id));
        if (body.credentialId !== undefined) {
          await tx
            .update(agentTool)
            .set({ credentialId: body.credentialId })
            .where(eq(agentTool.id, params.toolId));
        }
      });
      const updated = await readDefinition(params.toolId, params.teamId);
      return definitionDto(updated!.agent_tool, updated!.http_tool);
    },
    {
      teamPermission: ['agent_tools', 'create'],
      params: toolParams,
      body: t.Object({
        label: t.Optional(t.String({ minLength: 1, maxLength: 120 })),
        description: t.Optional(t.String({ maxLength: 2000 })),
        method: t.Optional(methodSchema),
        path: t.Optional(t.String({ minLength: 1, maxLength: 2000 })),
        credentialId: t.Optional(t.Nullable(t.Numeric())),
        staticHeaders: t.Optional(t.Record(t.String(), t.String())),
        params: t.Optional(t.Array(paramSchema, { maxItems: 64 })),
      }),
      response: { 200: t.Any(), ...errors(400, 401, 403, 404) },
      detail: {
        summary: 'Update an HTTP tool',
        description: 'Edit the definition or rebind the connection. The tool key does not change.',
      },
    },
  )

  .delete(
    '/teams/:teamId/http-tools/:toolId',
    async ({ params }) => {
      const existing = await readDefinition(params.toolId, params.teamId);
      if (!existing) throw new HttpError(404, 'Tool not found');
      // The definition and the agent links follow the configured row by cascade.
      await db.delete(agentTool).where(eq(agentTool.id, params.toolId));
      return noContent();
    },
    {
      teamPermission: ['agent_tools', 'delete'],
      params: toolParams,
      response: { 204: t.Void(), ...errors(401, 403, 404) },
      detail: {
        summary: 'Delete an HTTP tool',
        description: 'Remove the tool and its enablements. Agents lose it at once.',
      },
    },
  );
