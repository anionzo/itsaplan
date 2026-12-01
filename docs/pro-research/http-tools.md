# HTTP tools (custom agent tools)

Pro spec: a team creates its own HTTP tools in a form — "any service with an API":
- A tool sends a request to a service through a **team credential** holding the service
  address and key.
- The agent fills each parameter, or a person sets a **fixed value the agent never sees**
  (secret/constant injection).
- A connection can have a **check path** so the credential check tests the key before saving.
- UI: "Create HTTP tool" button, tools grouped as "Custom tools". Locked tools made in
  other editions render "Needs Cloud or Pro" but are kept as-is.

## What CE has

- The exact seam: `setToolSource` — `apps/api/src/modules/agents/tools/extension.ts:47`.
  One `ToolSource` with key (`'http'` — the key the CE web stub literally names),
  `tools(teamId, rows)` returning `Map<configuredToolId, SourceTool>` where `SourceTool`
  has `name/label/description/supported/inputSchema/execute(input, call)`, and
  `search(teamId, text)`. Tool keys are `<source>:...`. The core then lists/enables/
  deletes them like catalog tools, hands them to internal agents and external agents
  over MCP. `execute` receives `{agentId, teamId, credential, runId?, request?}`.
- `setExtraIntegrations` in `@repo/agent-tools` — adds 'service' integrations to the
  catalog (for the credential type: service address + key + check path).
- SSRF guard: `@repo/net` `pinnedFetch` — mandatory for any supplied URL (repo rule).
- Web slot: `useToolSources()` returning `ToolSourceEntry[]`:
  `{ kind: 'source', key, CreateButton, Editor, Row? }` with
  `ToolEditorProps = { teamId, tool, onClose, onCreated }` — consumed both on the team
  Tools page and in the agent editor's tool picker.
- Downgrade pattern: `tool.supported === false` renders `NeedsProLink` — replicate.

## Implementation plan

1. Schema: `http_tool` — id, team_id, name, label, description, method, path template,
   credential id (ref integration credential), param definitions jsonb (name, in
   path/query/header/body, type, required, fixed-vs-agent-filled), created_by. Params
   with fixed values are stored encrypted or at least never returned to the agent-facing
   schema — the agent's inputSchema only exposes agent-filled params.
2. API: CRUD routes under the team (`teamPermission` guard), plus `setToolSource`
   install implementing execute: build URL from template + params, sign with credential
   secret (decrypt via APP_ENCRYPTION_KEY flow — copy how catalog integrations do it),
   send through `pinnedFetch`, map response.
3. Credential type: register a 'service' integration with `setExtraIntegrations` — base
   URL + API key fields + optional check path.
4. Web: real `useToolSources` entry — CreateButton opening the editor form (method,
   path, params table, credential picker), Editor for create/edit. Copy the form UX of
   an existing catalog tool editor.
5. Tests: execute with a local test HTTP server; verify SSRF refusal for private hosts;
   verify fixed params never reach the agent schema.

## Effort estimate

Medium — the seam does the heavy lifting. The param-template editor UI is the bulk.
High agent-power value; pairs well with workflows later.
