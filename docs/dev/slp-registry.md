# SLP Paseo integration

Status: implementation draft. Date: 2026-12-05.

SLP runs Paseo agents on many machines. Each machine has one or more hubs, meaning coordination
repositories such as `Supervision`. The integration has three pro parts: the hub/session registry,
the embedded Paseo web console, and supervision dispatch through existing agent schedules. The
registry answers four questions centrally:

- which hub is on which machine, and which toolkit commit it runs;
- which Paseo session created which agent, and what state each agent is in;
- which machine and Paseo host can reopen an old session;
- which Itsaplan issue a session serves, when the launcher provided that link.

The registry stores operational metadata. It does not store daemon passwords, pairing offers,
API key values, provider credentials, environment variables, or agent transcripts. The optional
embedded-console connection store is separate from these registry tables and has stricter secret
rules.

## Architecture decisions

1. **Build extension.** SLP is specific to this deployment. Its tables follow the workflow
   extension: hand-written SQL in `apps/api/pro-migrations`, table declarations beside the routes,
   and the module split into `index.ts`, `model.ts` and `service.ts`.
2. **Team scope.** Agents, API keys and the permission matrix are team-owned in Itsaplan. A hub
   belongs to the team that operates it. A hub serving several teams is registered to its
   operations team; separate teams use separate hubs.
3. **Dedicated permission.** The build registers `slp_registry` as a permission extension derived
   from `ai_agents`, with only `read` and `edit`. A machine key should use a dedicated project role
   that grants only `slp_registry`.
4. **Exact-key ownership.** Team members with `slp_registry:edit` administer the registry, but a
   machine using an API key may write only the hub bound to that key. This stops one machine key
   from overwriting another machine's hub.
5. **Paseo web is a separate static artifact.** Paseo web is an Expo/React Native Web export, not
   a set of React components that Next.js can import. The pro build serves a pinned
   `expo export --platform web` artifact. Itsaplan embeds that artifact; it does not compile Paseo
   source into `apps/web`.
6. **Origin isolation.** The recommended deployment serves the Paseo artifact on a dedicated host
   such as `paseo.plan.example.com` through the same reverse proxy, then embeds it in Itsaplan.
   This needs no separate Cloudflare Worker. Serving it at same-origin `/paseo` is technically
   possible with Expo `experiments.baseUrl`, but Paseo JavaScript then has the same browser origin
   as the Itsaplan API. Use that mode only when the Paseo artifact is trusted as first-party code.
7. **Column automation reuses status schedules.** Core Itsaplan already starts an agent run when an
   issue enters a column. The supervision trigger is a `status` schedule on an external agent whose
   runner runs on the Paseo machine. No new server-side control-plane scheduler is needed.
8. **File-based sync first.** The existing hub files are the phase 1 source. Direct daemon sync
   through `@getpaseo/client` is evaluated later because it needs the daemon password or relay
   credentials and a long-lived client.
9. **No Python in this repository.** Itsaplan is a Bun/TypeScript monorepo. A Python sync script is
   acceptable only inside the separate `slp-toolkit` repository because the registry API is plain
   HTTP.
10. **Issue links belong to the registry.** The core `issue` table has no Paseo id. One issue can
    have many sessions over time, and Paseo is one external runtime. `slp_session.issue_id` points
    from a session to its issue, so the core schema stays independent of Paseo.

## Source data

### Hub payload

`hub.json`:

```json
{
  "hubId": "8ee7f37a-5eb3-4e66-991d-b03718dbed32",
  "name": "supervision",
  "host": "HOST-01",
  "os": "windows",
  "path": "D:\\CODE\\Supervision",
  "toolkitRemote": "https://github.com/example/slp-toolkit.git",
  "toolkitCommit": "2f0b19f",
  "installedAt": "2026-12-01T10:00:00.000Z",
  "installedByAgent": "paseo-agent-id",
  "installedByProvider": "devin/swe-2-1-medium",
  "updatedAt": "2026-12-04T10:00:00.000Z",
  "updatedByAgent": "paseo-agent-id",
  "projects": ["project-a", "project-b"],
  "paseoServerId": "daemon-server-id",
  "paseoAppBaseUrl": "https://paseo.example.com"
}
```

- `hubId`, `name`, `host` and `os` are required.
- `hubId` is a uuid generated once by the machine.
- `projects` is a list of at most 100 hub-local project names.
- `paseoServerId` and `paseoAppBaseUrl` may be absent.
- `paseoAppBaseUrl` is an HTTPS origin with no credentials, query string or fragment. The API stores
  the normalized origin without a trailing slash.
- `path`, `toolkitRemote`, `toolkitCommit`, agent fields and source timestamps may be absent.

A file-based sync client may not know `paseoServerId`. An administrator can enter it in the UI, or
a later direct daemon bridge can fill it from Paseo's server information. A missing server id hides
deep links; it does not block registration or lineage sync.

### Session event payload

One line of `sessions.jsonl`:

```json
{
  "ts": "2026-12-04T10:05:00.000Z",
  "hubId": "8ee7f37a-5eb3-4e66-991d-b03718dbed32",
  "host": "HOST-01",
  "project": "project-a",
  "by": "caller agent",
  "event": "created",
  "agentId": "agent-uuid",
  "parentId": "parent-agent-uuid",
  "name": "peer-1204-210931",
  "role": "peer",
  "provider": "devin",
  "model": "swe-2-1-medium",
  "thinking": "medium",
  "task": "MKT-42 | projects/project-a/task-42.md",
  "report": "reports/task-42.md",
  "cwd": "project-a",
  "status": "running",
  "workspaceId": "paseo-workspace-id",
  "issueKey": "MKT-42"
}
```

- `ts`, `event` and `agentId` are required.
- `event` is `created`, `registered` or `status`.
- `hubId`, when present, must equal the hub in the request path.
- `parentId` is the Paseo parent agent id within the same hub.
- `workspaceId` is the Paseo workspace, not an Itsaplan workspace.
- `issueKey` is the Itsaplan issue key, for example `MKT-42`, when the launcher knows it.
- `role` is normally `supervisor`, `lead` or `peer`; the API stores other non-empty values as text.
- Missing fields are absent.

### Validation and size limits

- A batch has at most 200 events.
- The uncompressed batch request body is at most 1 MiB.
- One serialized event is at most 16 KiB.
- Text fields are at most 2,000 characters.
- `task`, `report`, `cwd` and `status` are at most 4,000 characters.
- `projects` entries are at most 200 characters.
- `ts` and hub source timestamps must be valid ISO-8601 timestamps with a timezone and at most
  millisecond precision. The API normalizes them to UTC `YYYY-MM-DDTHH:mm:ss.sssZ` before storage
  and hashing.
- The API ignores unknown event fields and does not store them. This prevents a future toolkit field
  or accidental secret from entering `payload` before the API knows that field.
- The API uses this allowlist for events: `ts`, `hubId`, `host`, `project`, `by`, `event`,
  `agentId`, `parentId`, `name`, `role`, `provider`, `model`, `thinking`, `task`, `report`, `cwd`,
  `status`, `workspaceId` and `issueKey`.

## Schema

The migration is `apps/api/pro-migrations/0009_slp_registry.sql`. Table declarations live in
`apps/api/src/pro/slp/tables.ts`, following `pro/workflows/tables.ts`. No rows are deleted by the
API. Database cascades still remove rows when their owning team or hub is deleted.

### `slp_hub`

- `id` uuid primary key — the hub id generated by the machine.
- `team_id` integer not null, references `team(id)` on delete cascade.
- `name`, `host`, `os` text not null.
- `path`, `toolkit_remote`, `toolkit_commit`, `installed_by_agent`, `installed_by_provider` and
  `updated_by_agent` text nullable.
- `installed_at`, `updated_at_source` timestamptz nullable.
- `projects` text array not null, default empty.
- `owner_key_id` text nullable, references `apikey(id)` on delete set null.
- `paseo_server_id`, `paseo_app_base_url` text nullable.
- `last_seen_at` timestamptz not null.
- `created_at`, `updated_at` timestamptz not null.
- Index `(team_id, last_seen_at)`.

The hub id is globally unique because it is a machine-generated uuid. There is no separate
`(team_id, id)` unique constraint: it would be redundant with the primary key.

### `slp_session`

- `hub_id` uuid not null, references `slp_hub(id)` on delete cascade.
- `team_id` integer not null, references `team(id)` on delete cascade, denormalized for list queries.
- `agent_id` text not null — the Paseo agent id, unique within one hub rather than globally.
- `project_key` text nullable — the hub-local project name from the event.
- `role` text nullable.
- `name`, `provider`, `model`, `thinking` text nullable.
- `parent_agent_id` text nullable — parent within the same hub.
- `task_ref`, `report_path`, `cwd`, `status_text` text nullable.
- `paseo_workspace_id` text nullable.
- `state` text not null, default `'unknown'` — one of
  `running|idle|closed|archived|handed_off|unknown`.
- `issue_id` integer nullable, references `issue(id)` on delete set null.
- `issue_link_locked` boolean not null, default false — manual issue corrections block event relinks.
- `started_at` timestamptz not null — the earliest accepted event time known for the session.
- `last_event_at` timestamptz not null — the newest accepted event time used by the projection.
- `archived_at` timestamptz nullable.
- Unique `(hub_id, agent_id)`.
- Indexes `(team_id, project_key)`, `(hub_id, parent_agent_id)`, `(team_id, name)`,
  `(team_id, agent_id)` and `(team_id, issue_id)`.

There is no `run_id` column. A reliable source linking a Paseo session to an Itsaplan agent run does
not exist in the file-based format. Add that link only when the direct daemon or launcher integration
can provide it.

### `slp_session_event`

- `id` bigserial primary key.
- `hub_id` uuid not null, references `slp_hub(id)` on delete cascade.
- `agent_id` text not null.
- `kind` text not null — `created`, `registered` or `status`.
- `payload` jsonb not null — the allowlisted event fields after validation, with the effective path
  `hubId` present and timestamps normalized.
- `ts` timestamptz not null — event time as sent.
- `dedup_key` text not null unique — sha256 hex of canonical JSON.
- Index `(hub_id, agent_id, ts)`.

Canonical JSON is UTF-8 JSON with sorted object keys, no whitespace and absent fields omitted. The
canonical event is the normalized payload object: it keeps the source field names, removes unknown
fields, normalizes timestamps and always contains the path `hubId`, even when the line omitted it.
Hashing the whole validated event avoids treating a corrected task or parent as a duplicate when it
shares only timestamp and status with an older line.

## Issue linking

A session is linked to an issue through `slp_session.issue_id`. The link direction is intentional:

- One issue can have many sessions.
- One phase 1 session has at most one issue. A session spanning several issues stays unlinked or is
  split by the launcher.
- The core issue schema has no Paseo-specific column.
- The issue page can query the registry backwards through `issue_id` without storing anything on
  the issue.

The launcher sends `issueKey` in any event. The API resolves the key only inside the hub's team. A
missing or unknown key does not reject the event; the event is stored and `issue_id` stays null.
While `issue_link_locked` is false, a resolved key on a projection-updating event sets or replaces
`issue_id`. An equal-time or older event can fill `issue_id` only while it is null. When
`issue_link_locked` is true, events never change `issue_id`.

A browser user with `slp_registry:edit` can set or clear `issue_id` through the session patch route.
The patch sets `issue_link_locked` true unless the body explicitly passes `issueLinkLocked: false`;
unlocking lets later events control the link again. The API refuses an issue outside the hub's team.
The browser issue picker searches issue keys and titles across the team under `slp_registry:edit`; it does
not require `work_items:read`.

## Event projection

The service separates storing events from projecting the current session row.

1. Accepted events in one batch are processed in ascending `ts` order. Equal timestamps keep their
   original batch order.
2. Every accepted event is inserted into `slp_session_event`, even when it is older than the
   current projection.
3. `started_at` moves backwards when an older event arrives. It never moves forwards after the
   first event.
4. An event newer than `last_event_at` updates the projection. Fields present in that event replace
   the corresponding session fields. Absent fields keep their values.
5. An event with `ts` equal to or older than `last_event_at` only fills metadata fields that are
   still null. It does not change `state`, `status_text` or `last_event_at`.
6. `issue_id` follows the issue-linking rules, including `issue_link_locked`.
7. `archived_at` is the earliest event time whose status inferred `archived`.

This ordering makes resend and backfill safe without making one event batch a transaction.

## State inference

`state` is derived in the service and never accepted from the client. For the event that updates
the projection:

1. If `status` lowercased contains `handoff` or `handed off`, use `handed_off`.
2. If it contains `archived` or `archive`, use `archived`.
3. If it contains `closed`, `done`, `exited`, `finished` or `terminated`, use `closed`.
4. If it contains `idle`, `waiting` or `sleep`, use `idle`.
5. If it contains `running`, `working`, `busy` or `started`, use `running`.
6. If no status rule matches and the kind is `created` or `registered`, use `running`.
7. If no rule matches, keep the previous state; if there is none, use `unknown`.

A `closed`, `archived` or `handed_off` state is terminal only for unclassified later status events.
A later event that matches a rule can move the session out of that state. The vocabulary lives in
one constant map in the service so the toolkit can align its status words.

## REST API

The module is `apps/api/src/pro/slp/`, mounted from `planner.ts` with the other build routes. The
build extension registers `slp_registry` before the first request. The routes use `authContext`,
`guards` and `teamPermission`. Reads require `slp_registry:read`; writes and registry administration
require `slp_registry:edit`. There are no delete routes.

### Routes

| Route | Behavior |
|---|---|
| `PUT /teams/:teamId/slp/hubs/:hubId` | Upsert from the hub body. Sets `last_seen_at`. On the first write made with an API key, binds `owner_key_id` to that key. Answers the hub DTO. |
| `PATCH /teams/:teamId/slp/hubs/:hubId` | Browser-session administration of `paseoServerId`, `paseoAppBaseUrl` and `clearOwnerKey`. |
| `GET /teams/:teamId/slp/console` | Read team console origin, embedding toggle and password sync flag. |
| `PUT /teams/:teamId/slp/console` | Browser-session administration of `consoleOrigin`, `embedEnabled` and `passwordSyncEnabled`. |
| `GET /teams/:teamId/slp/console/profiles` | Browser-session list of saved console profiles (metadata and trust fingerprint only). |
| `POST /teams/:teamId/slp/console/pairing/preview` | Browser-session parse of a pairing link, returning `serverId`, relay endpoint and trust fingerprint without saving. |
| `POST /teams/:teamId/slp/console/pairing/confirm` | Browser-session confirmation of a pairing link, trust fingerprint, label and optional password. |
| `DELETE /teams/:teamId/slp/console/profiles/:profileId` | Browser-session removal of a saved console profile. |
| `POST /teams/:teamId/slp/console/bootstrap` | Browser-session creation of a single-use 60-second bootstrap token (`slp_registry:edit`). |
| `POST /slp-console/bootstrap/exchange` | Public single-use token exchange returning matching host profiles and trust-pin conflicts. |
| `POST /teams/:teamId/slp/hubs/:hubId/events` | Body `{ events: [<line>, ...] }`. Validates each line independently and answers `{ accepted, duplicates, rejected: [{ index, reason }] }`. |
| `GET /teams/:teamId/slp/hubs` | List hubs with session counts grouped by state. |
| `GET /teams/:teamId/slp/hubs/:hubId` | One hub with projects, toolkit information, Paseo link metadata and sync health. |
| `GET /teams/:teamId/slp/sessions` | Paged session list with filters `hubId`, `project`, `role`, `state`, `issueId` and `q`. |
| `GET /teams/:teamId/slp/hubs/:hubId/sessions/:agentId/tree` | Ancestors and descendants within the same hub. Answers `{ session, ancestors, descendants }`. |
| `PATCH /teams/:teamId/slp/hubs/:hubId/sessions/:agentId` | Browser-session correction of `issueId` and `issueLinkLocked`. |

The tree route carries `hubId` because `agentId` is unique only within one hub.

### Hub upsert semantics

- A `hubId` in the `PUT` body must equal the path id. A mismatch answers 400.
- `PUT` replaces the machine-owned fields from `hub.json`. An absent optional machine field becomes
  null, and an absent `projects` becomes an empty array.
- `paseoServerId` is merge-only on `PUT`: a non-empty value updates the row, while an absent
  or null value keeps the existing value. This prevents a file-based sync from erasing a value
  entered by an administrator.
- `paseoAppBaseUrl` is ignored on machine API key `PUT` requests and keeps the existing value.
  Only a browser session with `slp_registry:edit` (`PATCH`, or browser `PUT`) sets or clears it,
  preventing a machine key from redirecting deep-link origins.
- `PATCH` can set or clear the two Paseo fields.
- `PATCH` uses `{ "clearOwnerKey": true }` to clear `owner_key_id`. Clients cannot write an arbitrary
  key id.
- A hub id already owned by another team answers 404. Phase 1 has no team transfer flow; a machine
  moving teams registers a new hub id.
- `owner_key_id` is never accepted from the request body.

### Session list semantics

- The list uses `page` and `pageSize`: page 1 and 25 rows by default, maximum page size 100.
- Rows sort by `last_event_at` descending, then `hub_id` and `agent_id` ascending for a stable order.
- `q` case-insensitively matches a full `agent_id`, an `agent_id` prefix of at least 7 characters,
  or a substring of `name` and `task_ref`.
- `issueId` filters sessions linked to that issue. The issue detail panel uses this filter.
- `project` filters the hub-local `project_key`, not an Itsaplan project key.

### Tree semantics

- `ancestors` is root-first. A direct parent is the last ancestor.
- `descendants` is a flat list sorted by `started_at`, then `agent_id`. Each row carries
  `parent_agent_id`, so the UI can indent it.
- A cycle stops at the repeated node and does not fail the request.
- A missing parent is omitted from `ancestors`; the stored `parent_agent_id` still appears on the
  session row.

### API key ownership

`authContext` exposes `apiKeyId` when the request was authenticated by `x-api-key`; it is null for a
browser session and for MCP OAuth. This is the key id better-auth already puts in the API-key
session. No handler reads the key value.

- A write authenticated by an API key must satisfy the team permission and, when `owner_key_id` is
  set, use exactly that key.
- A write from another API key answers 403, even when that key's user has `slp_registry:edit`.
- A browser session with `slp_registry:edit` may update any hub in the team and may clear
  `owner_key_id`.
- Deleting the API key clears the foreign key. The next write from a permitted API key binds the hub
  again.
- MCP OAuth does not write the registry in phase 1. Reads through MCP follow the same permission.

### Batch semantics

- A structurally valid batch always answers 200, including when every line is rejected. The response
  body carries the per-line result. This keeps line validation separate from transport and envelope
  errors.
- The envelope itself answers 400 when `events` is missing or not an array, the batch has more than
  200 events, or the request body exceeds 1 MiB.
- Authentication and ownership failures answer 401 or 403.
- The events route answers 404 when the hub does not exist in the path team. Events cannot create a
  hub implicitly; the sync client upserts the hub first.
- A batch is not one transaction. For each accepted line, the event insert and session projection
  update commit in one per-line transaction, so one bad line never blocks a batch and a retried batch
  converges.
- `accepted` counts new events inserted. `duplicates` counts dedup-key conflicts. A duplicate is not
  projected again.
- A line missing `agentId`, `event` or `ts` is rejected with a per-line reason.
- A line whose `hubId` differs from the path is rejected.
- A line whose `event` is not `created`, `registered` or `status` is rejected.
- A line with an invalid timestamp, oversized field or wrong field type is rejected.
- `last_seen_at` is updated after every authenticated event batch with a valid envelope, including a
  batch whose lines are duplicates or rejected.

## Paseo linking

A session row can be opened in Paseo when its hub has `paseo_server_id`:

```text
<paseoAppBaseUrl>/h/<paseoServerId>/agent/<agentId>
```

The host-level sessions page is:

```text
<paseoAppBaseUrl>/h/<paseoServerId>/sessions
```

When `paseo_app_base_url` is null, the UI uses `https://app.paseo.sh`. Path segments are URL-encoded.

Paseo pairing links use either of these forms:

```text
<paseoAppBaseUrl>/#offer=<base64url-connection-offer>
<paseoAppBaseUrl>/#connect=<urlencoded-relay-uri>
```

The offer contains the daemon server id, daemon public key and relay endpoint. It does not contain
the daemon password. Upstream Paseo stores pairing state in browser storage, so pairing done in one
browser does not appear in another browser without the synchronization flow below.

Registry rules:

- Never store a daemon password, a raw pairing offer, or a `password=` query parameter in the
  registry tables.
- Store only `paseo_server_id` and the non-secret Paseo app base URL needed to build links.
- `paseo_app_base_url` is a hub-level link override. The central embedded console origin is
  deployment or team configuration, not machine-owned registry data.
- The UI uses the embedded console when the team has one configured. Otherwise it opens Paseo in a
  new tab. It links the host sessions page when no agent id is known.
- If the user has no usable host profile in that browser, Paseo shows its own setup or pairing
  flow. Itsaplan does not inspect cross-origin storage.

## Embedded Paseo web

Paseo web is the static export of the upstream `packages/app` package. The upstream deployment runs
`expo export --platform web` and publishes the resulting `dist` directory as static files. The app
connects from the browser to the daemon or relay; hosting the files does not host a Paseo daemon.

The pro packaging keeps Paseo outside the Itsaplan workspace dependency graph:

1. Pin one upstream Paseo commit or release.
2. Build the web export in a separate packaging job or container stage.
3. Serve the export as static files on the configured Paseo console host.
4. Add the small bootstrap page described below beside the export.
5. Embed the console in Itsaplan through an iframe on a team page.
6. Keep the upstream artifact version visible in team settings so daemon/protocol drift is visible.

The recommended host is a dedicated subdomain of the same deployment, for example
`paseo.plan.example.com`. The reverse proxy can route that host to the same static artifact without
Cloudflare Workers. The subdomain gives the Paseo artifact its own browser origin, storage and
permission boundary while keeping one product deployment.

Same-origin `/paseo` hosting is a fallback for installations that cannot add a subdomain. Expo can
prefix assets through `experiments.baseUrl`, but the exported artifact still runs as JavaScript in
the Itsaplan origin. A vulnerability or malicious dependency in that artifact can call the Itsaplan
API with the user's session. The spec does not use same-origin hosting as the default.

## Paseo connection state synchronization

Paseo stores host profiles in browser storage under `@paseo:daemon-registry`. The stored value is
a JSON array of host profile objects. A profile contains the daemon server id, connection endpoint
data, the daemon public key for relay E2EE, optional appearance data and an optional daemon
password. Paseo stores the device client id separately under `@paseo:client-id-v1`.

The account sync design is:

- Sync host profiles, not the device client id. Each browser keeps its own client id.
- Treat the daemon public key and relay endpoint as trust pins. Treat the complete parsed profile
  as credential-like data because it is enough to reconstruct a pairing link.
- Treat the daemon password as a secret.
- Never store the raw pairing offer. When an administrator pastes a pairing link once, the API
  parses the server id, relay endpoint, TLS flag and daemon public key, stores those fields, and
  discards the encoded offer.
- Pasting the link is a trust decision. Before saving, the UI shows the server id, relay endpoint
  and daemon key fingerprint, and the administrator must explicitly confirm them. This replaces the
  upstream Paseo pairing confirmation, because bootstrapping a saved host profile does not trigger
  that confirmation again.
- Itsaplan consumes the pairing link centrally once. It does not pass the raw link into every
  browser, because that would repeat Paseo's pairing confirmation and password flow in each browser.
- The default secure mode syncs only the non-secret host profile. A password-protected daemon asks
  for its password once in each browser.
- A team may explicitly enable password synchronization when automatic continuation is required.
  The password is encrypted at rest and returned only by the single-use bootstrap exchange.

The bootstrap flow works without changing the Paseo application bundle:

1. The user opens the embedded console in Itsaplan.
2. The API creates a single-use bootstrap token tied to the user and team. The token expires after
   60 seconds.
3. The iframe first loads the bootstrap page on the Paseo console origin with the token in the URL
   fragment.
4. The bootstrap page reads the local registry and sends the token plus a fingerprint of each local
   host trust pin to the bootstrap API.
5. The API consumes the token, compares trust pins, and returns only missing or matching profiles.
   A server id with a different local daemon public key, relay endpoint or TLS setting is returned
   as a conflict, without its password.
6. The bootstrap page merges the returned host profiles into `@paseo:daemon-registry`, removes
   the token from the URL, and redirects into the Paseo app.
7. When password synchronization is disabled or no password is stored, the written profile has no
   password and Paseo asks for it in that browser.

The merge preserves hosts that do not belong to the team. For a matching host, the merge preserves
local label and appearance choices, updates connection data, and writes the password only when the
exchange returned one. An unreadable or conflicting local entry is left unchanged.

The console reverse proxy exposes one bootstrap API route and forwards it to the Itsaplan API. The
bootstrap page calls that route as a same-origin relative URL. The console origin receives no broad
CORS access to the Itsaplan API and never uses the Itsaplan session cookie.

A normal registry or console DTO never contains the password. Only the bootstrap exchange can
return it, and only to a user allowed to use the console. After bootstrap, upstream Paseo keeps the
password in that browser's storage; encryption at rest protects only the server copy. This is still
a team-shared machine credential: any user allowed to control that Paseo host can perform the same
machine actions through the console. Its storage therefore needs encryption at rest, audit logging,
rotation and a clear off switch.

### Console storage

Phase 6 adds three pro tables. They are separate from the phase 1 registry tables:

- `slp_console_config`: `team_id` primary key, nullable `console_origin`,
  `password_sync_enabled` default false, `embed_enabled` default true, and timestamps.
- `slp_console_profile`: uuid id, `team_id`, `server_id`, nullable label, `profile_ciphertext`,
  `trust_fingerprint`, nullable `password_ciphertext`, nullable password metadata, nullable
  `trusted_by`, nullable `trusted_at`, and timestamps. `profile_ciphertext` is the encrypted Paseo
  host profile with the password field removed. `trust_fingerprint` is a hash of the server id,
  daemon public key, relay endpoint, TLS flag and security mode. `(team_id, server_id)` is unique.
- `slp_console_bootstrap`: uuid id, `team_id`, `user_id`, unique `token_hash`, `expires_at`,
  nullable `used_at`, nullable result metadata, and `created_at`. The API stores only the token
  hash.

`trust_fingerprint` is the SHA-256 hex digest of the canonical trust-pin string:

```text
${serverId}|${daemonPublicKeyB64}|${relayEndpoint}|${useTls}|${minimumSecurityMode ?? ''}
```

where `serverId` and `daemonPublicKeyB64` are trimmed, `relayEndpoint` is normalized `host:port`
(or `[ipv6]:port`) with the hostname lowercased, `useTls` is `true` or `false` (defaulting to
`port === 443` when omitted from an `#offer=` payload), and `minimumSecurityMode` is `protected` or
an empty string. Both the API and the browser bootstrap page compute this exact digest. Because Paseo
0.19.1 automatically upgrades a relay connection's `minimumSecurityMode` to `protected` after a
protected handshake, the bootstrap exchange accepts either `minimumSecurityMode` state for the exact
same `(serverId, daemonPublicKeyB64, relayEndpoint, useTls)`, and the bootstrap merge preserves any
existing local `minimumSecurityMode: "protected"` pin without downgrading it.

`console_origin` is an HTTPS origin with no credentials, query string or fragment. A pairing link
containing `password=` is rejected; the administrator enters the password in a separate password
field when password synchronization is enabled. The API validates the plaintext profile against the
same pinned Paseo version as the packaged web artifact, then encrypts it with the existing
`encryptSecret` credential encryption before storage.

The bootstrap-token creation route requires a browser session with `slp_registry:edit`. It rejects
machine and user API keys because the machine registry key must not become a way to read console
secrets. The bootstrap exchange itself uses only the single-use token.

Paseo documents a principal/credential permission model. The researched web client still uses the
daemon password for remote browser connections, so this spec does not depend on that model.

## Task automation through existing schedules

Core Itsaplan already has the trigger needed for “move a task into a column, then supervise it”. A
`status` agent schedule queues a run when an issue enters the selected column, either by a move or
by creation. `delaySec` can wait before pickup; the run is canceled if the issue leaves the column
during that delay.

The supervision setup uses existing core behavior:

1. Create an external agent, for example `SLP Supervisor`, in the operations team.
2. Run its runner on the machine that may control Paseo.
3. Configure the runner command as the toolkit supervision entrypoint, for example
   `slp-cloud supervise`.
4. Create a `status` schedule for the target column, such as `Supervision`.
5. When an issue enters that column, the runner receives the scheduled prompt and
   `ITSAPLAN_RUN_ID`.
6. The command reads issue details through Itsaplan MCP or the API, then uses the local Paseo CLI
   or SDK to create or control the Paseo session.
7. The command is a dispatcher: it starts or attaches the Paseo session, prints a short result and
   exits. The long-running work belongs to Paseo, not to the Itsaplan runner process.
8. The launcher writes lineage events with `issueKey`, so the registry links the resulting Paseo
   session back to the issue.

This design keeps Paseo control credentials on the machine. The Itsaplan server does not need a
daemon password, relay credential or direct network path to the machine for automation. The
workflow engine is not required for this trigger; it remains useful for multi-step review chains,
not for basic column-to-supervision dispatch.

## Sync client contract

The sync client lives in `slp-toolkit`, not in this repository.

- `slp-cloud sync --once` reads `hub.json` and new lines of every `projects/*/sessions.jsonl`,
  calls `PUT` then `POST`, prints one summary per hub, and exits non-zero on transport failure or
  when any line is rejected.
- `slp-cloud sync --once --json` prints machine-readable `{ hubId, accepted, duplicates, rejected }`
  so automation can monitor it.
- The client splits output into batches of at most 200 events and at most 1 MiB before sending.
- The client validates its own lines before sending. A locally invalid line goes to the dead-letter
  file without blocking later lines.
- After a 200 response, the client writes rejected lines to `<SLP_HOME>/cloud/dead-letter.jsonl`
  and advances the file cursor past the batch. Rejected lines are not retried forever.
- After a network error, 401, 403, 429 or 5xx, the client does not advance the cursor. The next run
  retries the same lines.
- A 400 response means the client built an invalid envelope. The client does not advance the cursor;
  this is a client bug or a local validation miss.
- `slp-cloud status` prints each file cursor, last successful sync, last error, dead-letter count
  and next scheduled run from `<SLP_HOME>/cloud/sync-status.json`.
- The normal `slp watch` schedule runs the sync. It writes no API key, daemon password or pairing
  offer into logs or status files.
- `path` and `cwd` are omitted when `cloud.json` sets `"sendPaths": false`.

A Python implementation of this client is acceptable in `slp-toolkit`. A new direct-daemon client
should be TypeScript because `@getpaseo/client` already implements the websocket, relay and E2EE
protocol.

## MCP

Phase 2 adds read-only tools through the existing `discover` and `execute_read` path:

- `slp_list_hubs` → hub rows with state counts.
- `slp_list_sessions` → the same filters as the REST list.
- `slp_session_tree` → the same payload as the REST tree route.
- `slp_find_session` → the same search semantics as `q`, returning at most 5 candidates with team,
  hub, host, state, issue key and Paseo deep link.

Every tool takes the team id explicitly or resolves it from the MCP project context. Writes stay
REST-only. Machines authenticate with an API key and do not need MCP for writing.

## Web UI

Phase 3 adds a team settings section named “SLP”.

- Hub table: name, host, OS, toolkit commit, last seen, state counts. A hub whose `last_seen_at` is
  older than 24 hours renders offline. A hub behind the newest seen toolkit commit renders outdated.
- Session list: state, role, name, project, provider/model, task, linked issue, last event time and
  host.
- Session detail: Supervisor → Lead → Peer as an indented tree, not a canvas graph. The workflow
  run dock and runner queue are the visual references, but no graph editor is reused.
- Detail actions: “Open in Paseo”, “Copy reopen command” (`paseo agent open <id>`), and “Copy send
  command” (`paseo send <id> --prompt-file …`). Each action labels the machine whose host it uses.
- Hub edit: enter or clear `paseoServerId` and `paseoAppBaseUrl`; clear the owner key during key
  rotation.
- Session edit: set or clear the linked issue with an issue picker.
- Sync health uses the REST counts and `last_seen_at`; the local `slp-cloud status` command remains
  the source for failures that never reached the API.
- The team page can embed the configured Paseo console. The console frame is a control surface;
  the registry list remains the permission-aware metadata view.

The issue detail uses the existing `IssueSectionExtras` extension seam. The panel calls the session
list with `issueId` and shows linked sessions, their state, host and “Open in Paseo” action. The
core issue table and core issue panel remain unchanged.

For live updates, add a computed `slpRegistry:<teamId>` scope beside the special `runnerQueue:1`
handling. The marker changes when a hub, session or accepted event changes. Do not write revision
rows with a team id in `project_id`: `revision.project_id` is project-scoped and participates in
project access checks.

## Security rules

- The registry never accepts or stores API key values, daemon passwords, pairing offers, provider
  credentials or environment variables.
- Console connection profiles are separate from registry rows. Their optional password field is
  encrypted at rest, never appears in normal DTOs and is exposed only through the single-use
  bootstrap exchange.
- The default console deployment uses a dedicated subdomain. Same-origin hosting requires an
  explicit trusted-artifact decision because it removes the browser origin boundary between Paseo
  and Itsaplan.
- The console origin sends `frame-ancestors` for the configured Itsaplan origins. Itsaplan embeds
  only the configured console origin.
- Bootstrap-token creation requires a browser session with `slp_registry:edit`. Registry machine
  keys cannot create bootstrap tokens or read console secrets.
- Bootstrap returns only administrator-confirmed console profiles.
- Console profile rows are credential-like operational secrets. They are never exposed through the
  ordinary registry DTOs, logs or analytics events.
- Event payloads store only the documented allowlist.
- `paseo_app_base_url` must use HTTPS, cannot contain credentials, a query string or a fragment, and
  cannot be written by a machine API key.
- Machine writes use exact-key ownership in addition to team permission.
- The sync client uses a dedicated external-agent API key for the machine, not a person's API key.
  One machine key may own several hubs on that machine. A personal key works technically but mixes
  machine audit and rotation with the person's account.
- The external agent is a member of one project in the operations team, with a role granting only
  `slp_registry` `read` and `edit`.
- A caller with `slp_registry` in one project of the team can administer that team's registry. This
  is intentional team-level scope; use separate teams for stronger isolation.
- API key rate limiting applies normally because sync requests use `x-api-key`.
- Responses include no server-side file paths when the client omitted them under `sendPaths: false`.

## Tests and acceptance criteria

1. Sending the same batch twice makes the second response count every line as `duplicates`, with no
   session or event duplication.
2. A `created` event with `parentId` builds the correct three-level tree; the tree route returns
   full ancestors and descendants and stops cycles.
3. Two hubs with the same project name keep data apart by `hub_id`.
4. Machine A's API key cannot write machine B's hub: 403.
5. A browser session with `slp_registry:edit` can clear `owner_key_id`; the replacement machine key
   can then claim the hub.
6. A hub id written to another team answers 404.
7. Session search finds a full agent id, a 7-character prefix, a name substring and a task substring.
8. Lines missing `agentId`, `event` or `ts` are rejected per line; valid lines in the same batch are
   still applied.
9. A line whose event `hubId` differs from the path is rejected.
10. A structurally valid batch with only rejected lines still answers 200 with every rejection.
11. Out-of-order events are stored. An older event fills missing metadata but does not overwrite the
    current state or `last_event_at`.
12. `issueKey` links only an issue in the same team. An unknown or foreign key leaves `issue_id`
    null without rejecting the event.
13. A manual issue correction is not overwritten by a later event carrying another `issueKey`.
14. Unit tests cover canonical dedup JSON, unknown-field stripping, state inference and projection
    ordering.
15. REST integration tests run against real test Postgres and cover permission success and failure,
    exact-key ownership, batch behavior, paging, search, issue linking and tree output.
16. MCP tests answer JSON in the documented shape in phase 2.
17. Paseo link tests cover default and custom app base URLs, URL encoding, missing server id, and
    absence of pairing secrets in stored or returned data.
18. Embedded-console tests cover bootstrap token expiry and single use, trust-pin conflict handling,
    password absence in normal DTOs, explicit fingerprint confirmation before saving a pairing
    profile, rejection of machine API keys, rejection of pairing links with embedded passwords,
    client-id non-synchronization and origin isolation headers.
19. Automation tests use a real status schedule and prove that entering the target column queues the
    external supervision run while leaving the column during `delaySec` cancels it.

## Implementation tasks

### Phase 1: schema and REST

1. Add the three table declarations and hand-written build migration.
2. Register the `slp_registry` permission extension at api startup.
3. Expose `apiKeyId` in `authContext` without changing cookie or MCP OAuth behavior.
4. Implement hub upsert, hub patch, event ingest, hub reads, session list, tree and session patch.
5. Implement canonical dedup, allowlist validation, state inference and projection ordering in the
   service.
6. Add unit and integration tests against real test Postgres.
7. Verify typecheck, lint, format and the api test suite.

Phase 1 is usable through plain HTTP after these tasks.

### Phase 2: MCP reads

1. Map the four read tools through `discover` and `execute_read`.
2. Add tests for filters, tree shape, deep links and permission failures.

### Phase 3: Web UI

1. Add a team-section extension seam through `@/cloud`; team settings has no pro seam today.
2. Add the pro team settings section and services.
3. Add hub list/detail, session list/detail, tree and edit dialogs.
4. Add the `IssueSectionExtras` panel using the `issueId` filter.
5. Add the computed live-refresh scope.
6. Reuse the workflow run dock and runner queue visual patterns without importing their feature
   components directly.

### Phase 4: Toolkit sync

1. Implement `slp-cloud sync --once`, `--json`, batching, cursor handling and dead-letter output.
2. Implement `slp-cloud status`.
3. Wire the command into `slp watch` in the `slp-toolkit` repository.

### Phase 5: Direct Paseo sync evaluation

1. Compare SDK metadata with the file-based lineage format on a real deployment.
2. Decide whether the bridge fills `paseo_server_id`, archive state and parentage directly.
3. Keep the REST registry API unchanged if the bridge only becomes another writer.

### Phase 6: Embedded console and supervision runner

1. Package the pinned Paseo web export as a separate static artifact.
2. Add deployment configuration for the dedicated console host and iframe embedding.
3. Add the team console settings, parsed connection profiles and optional encrypted password sync.
4. Implement the console config, profile, bootstrap-audit tables and encrypted password storage.
5. Implement the single-use bootstrap page and API exchange.
6. Implement `slp-cloud supervise` in the toolkit repository.
7. Document the external-agent runner and `status` schedule setup.
8. Add bootstrap, trust-conflict, permission and schedule integration tests.

## Limitations

- Phase 1 has no hub team transfer flow.
- Phase 1 has no server-side history of sync attempts. Sync health uses `last_seen_at`; failures
  before the API are visible in `slp-cloud status`.
- A session can link at most one issue.
- Phase 1 does not synchronize Paseo host profiles. Deep links depend on pairing state already in
  the browser.
- Automatic continuation on a new browser needs non-secret profile sync. For a password-protected
  daemon, full automatic continuation also needs explicit encrypted password synchronization.
- File-based sync cannot know live Paseo connection state. It knows only what the hub files report.
- The embedded console controls Paseo outside Itsaplan's permission system. Itsaplan controls who
  may open or bootstrap the console; Paseo controls what the daemon connection may do.
- Itsaplan does not display the conversation body or transcript in the registry. The metadata view
  answers health and lineage; the embedded console is the content and control view.
