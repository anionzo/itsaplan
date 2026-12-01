# HTTP tools — team-defined HTTP request tools

## Goal

A team defines its own HTTP tools (title, connection credential, path, parameters); agents
call them like catalog tools. Secret parameters stay invisible to the agent. Verified
2026-12-01.

## Constraints and non-goals

- ALL outbound requests through `@repo/net` `pinnedFetch` with `maxBytes` set — never
  plain fetch. pinnedFetch reads the whole body into memory, so maxBytes is mandatory.
- The source key MUST be exactly `http` — fixed by the CE stub (`ce/useToolSources.ts`)
  and the i18n/spec texts. Tool keys are `http:<name>`.
- Never patch the core create route — `createAgentTool` rejects non-catalog keys by
  design ("No route creates a source's tool: its extension writes the row"). Write own
  CRUD routes + own definition table.
- Only ONE ToolSource can exist at a time (`setToolSource` replaces the single global) —
  install exactly one.
- Non-goal v1: response transformation/jq, OAuth flows, per-tool rate limits.

## What CE already has (verified, exact)

- `ToolSource`/`SourceTool`/`ToolCall` interfaces — `apps/api/src/modules/agents/tools/extension.ts`
  (whole file 59 lines). Key parts: `tools(teamId, rows: {id, toolKey}[]) → Map<id, SourceTool>`;
  `search(teamId, text) → string[]`; `execute(input, call)` where `call = {agentId, teamId,
  credential (already decrypted), runId?, request?}`; `supported: false` keeps tool listed
  but no agent gets it.
- Fan-in: `agentToolSet()` — `tools/service.ts:263-311` — enables source tools for runs,
  chat and MCP uniformly; decrypts credential via `getCredentialSecret` path; name
  collisions suffixed `_<configuredToolId>`.
- Storage: `agent_tool` table (schema app.ts:1564-1603) — `teamId, toolKey, credentialId`,
  unique (team, key, credential); enablement m2m `agentToolLink`. **No columns for
  url/method/params/label — own definition table required**, keyed by agent_tool.id.
- Credentials: `integration_credential` encrypted AES-256-GCM whole-blob (redacted copy
  for display). `createCredential`/`updateCredential` merge semantics; url-typed fields
  force secret re-entry (`assertSecretsResent`) — reuse this machinery untouched.
- 'service' integration kind EXISTS in the type system (`kind: 'llm'|'tool'|'service'`)
  but no instance exists in CE — extension territory by design. `setExtraIntegrations`
  (packages/agent-tools/src/registry.ts:95) replaces the extra set; locked keys (exa,
  scrapecreators) unlock if we register same key — do not reuse those keys.
- `verify` hook per integration: one free request returning
  `'valid'|'rejected'|'unavailable'|'unknown'`; storage refused only on 'rejected'.
- `pinnedFetch` — packages/net/src/index.ts: DNS-pinned, no redirects, https-only outside
  dev, `publicOnly` policy, `SSRF_ALLOWED_HOSTS` env exempts internal hosts (important
  for self-hosted users calling internal services!), `timeoutMs`, `maxBytes`.
- Web contract — `features/teams/types/toolSource.ts`: `ToolSourceEntry = {kind:'source',
  key, CreateButton, Editor, Row?}`; `ToolEditorProps = {teamId, tool|null, onClose,
  onCreated?}`; editor renders inside `TeamAgentToolsSection` and inside the agent editor
  (which passes onCreated + wraps in `onSubmit` stopPropagation div — the editor form must
  not submit outer forms; CreateButton must be `type="button"`).
- i18n spec: `teams.tools.ownTool*` keys — editor fields are exactly: **title, connection
  (service credential), path, parameters**; preview values "Publish a post" / "Blog API".

## What to build — tasks

### T1 — schema + api CRUD

- Own table `http_tool` (own migrations dir): id, agent_tool_id unique FK cascade, label,
  description, method, path (template with `{param}` placeholders), static_headers jsonb,
  fixed_params jsonb (values hidden from agent), created/updated.
- CRUD routes under `/teams/:teamId/http-tools` — write agent_tool row (toolKey
  `http:<slug>`) + http_tool row in one transaction.
- Done when: api tests pass.

### T2 — source + execution

- One generic 'service' integration `http` — hmm, actually the connection credential
  needs a base URL per connection: register ONE service integration with credentialSchema
  `[{key:'baseUrl', type:'url'}, {key:'apiKey', type:'secret', required:false}, ...]` —
  decide exact fields at build from the preview; the url-type re-entry protection comes free.
- `setToolSource({key:'http', tools, search})` in pro/index.ts: `tools()` reads
  definitions by row ids, builds `SourceTool` with zod inputSchema derived from the free
  parameters (fixed params excluded — agent never sees them).
- execute: interpolate path params, merge query/body, auth header from credential,
  `pinnedFetch(url, {method, headers, body, timeoutMs: 30000, maxBytes: 1MB, publicOnly:
  false?})` — decide publicOnly: self-hosters need internal hosts, so default off and let
  SSRF_ALLOWED_HOSTS/operator policy govern; document this decision.
- Done when: api tests — mock server receives correct request, agent input schema hides
  fixed params, unsupported=false path works.

### T3 — web editor

- `pro/useToolSources.ts` returning `{kind:'source', key:'http', CreateButton, Editor}`.
- Editor form fields per i18n spec: title, connection picker (service credentials of the
  team + create-new inline), path, parameters table (name, location query/body/path,
  fixed-or-agent fill, fixed value masked).
- Register in pro/index.ts barrel; verify agent-editor inline creation flow (onCreated).
- Done when: browser walkthrough — create tool, enable on agent, agent calls it in chat.

## Behavior rules

- R1: deleting the credential disables the tool cleanly (`supported:false` while the
  instance cannot run it — tool stays listed).
- R2: fixed params never appear in inputSchema, description, or error messages.
- R3: redirects are never followed (pinnedFetch) — a 3xx is the tool result, surfaced as-is.
- R4: `search()` scans the definition table — implement it, the contract requires it.

## Open questions

1. Exact connection credential schema → derive from preview at build ("Blog API" implies
   base URL + key); if multiple auth styles needed (header vs query vs basic), start with
   header-only, note the limitation.
2. publicOnly on/off → decide per above; test both paths.

## Verification

Tests: CRUD, schema hiding, execution correctness (method/headers/body), SSRF refusal on
private IP when publicOnly, timeout/maxBytes behavior, credential rotation, deletion
cleanup. Browser: full create→enable→chat-call flow.

## Permissions

| Action | Who | Enforcement |
| --- | --- | --- |
| Create/edit/delete HTTP tools of a team | `agent_tools` permission — same as catalog tools | team guard `teamPermission` on the new CRUD routes |
| Manage connection credentials | `integrations` permission | existing credential routes, unchanged |
| Enable a tool on an agent | `agent_tools` on the agent's team | existing agentToolLink machinery |
| Execute | the agent, with its own role; secrets never enter inputSchema | runtime — fixed params invisible to the model |

- The url-re-entry invariant: changing a connection's base URL requires re-entering
  secrets (`assertSecretsResent`) — an editor without the secret cannot redirect it.

## Effort and notes

Medium — about a week. Phase 2. The machinery (credentials, registry, SSRF guard) is all
CE; the work is definitions + execution + one editor.
