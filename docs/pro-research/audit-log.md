# Audit log

Pro spec: one log per workspace (plus god-mode instance view) — "what people, AI agents
and SCIM do, with the value before and after each change", **including refusals**. Each
row: time, actor (person/bot/SCIM), action, object, client origin ("Chrome 141 · macOS ·
Web", "MCP", "Okta · SCIM"). Search, period picker, export. Covers sign-ins of every
method with reasons for refusals.

UI spec source: `apps/web/src/components/common/page/AuditLogPreview.tsx` — columns
Time/Who/Action/Where/From.

## What CE has

- **Nothing** — no audit table, no emission. But two seams:
  - `setRequestTracker` — `apps/api/src/shared/request-tracker.ts:37`. Every validated
    request is handed to the tracker before the handler with `{request, route, params,
    body}`; the tracker returns a `finish` callback receiving `{status, user, value}`
    before the response is sent. Registered globally in `app.ts` via
    `.use(requestTracking)`. This is the main emission seam.
  - `onProjectEvent(listener)` — `apps/api/src/modules/webhooks/emit.ts:69` — fan-out for
    every project domain event, inside the request/run that caused it.
- Retention-sweep pattern to copy: `runtime/trace-retention.ts`.
- Web slots: workspace section `{ id: 'audit-log', group: 'history' }` for all roles in
  `useWorkspaceSections`; god section `{ slug: 'audit-log', group: 'security' }` in
  `ce/godSections.ts`. Both currently render previews.

## Implementation plan

1. Schema (our migrations dir): `audit_event` — id, workspace_id (null = instance
   scope), actor_user_id / actor kind (user, agent, scim, system), action text key,
   object type + id, before jsonb, after jsonb, origin metadata (client, ip, user-agent
   parsed), created_at. Index on (workspace_id, created_at) cursor paging.
2. Emission: install a request tracker via `setRequestTracker`. Decide action taxonomy —
   derive from route template + method (e.g. `project.delete`, `settings.update`).
   Before-values: the tracker sees only request+response; for before/after diffs the
   service layer must snapshot — pragmatic start: record request body (after) + response,
   add before-values for high-value entities in a second iteration. Refusals come free:
   `finish` receives the error status — log 403s as denied actions.
3. Sign-ins: hook better-auth session creation events (check `docs/dev/auth.md` for
   hooks) — instance scope.
4. SCIM actions: the SCIM module writes are requests too, but actor must be tagged from
   the scim token context.
5. Retention sweep + god-mode setting for retention days.
6. Read routes: `GET /workspaces/:id/audit-log` (cursor paged, filter by period/search)
   + `GET /god/audit-log`. Export = CSV stream endpoint.
7. UI: replace both previews with the real table (copy preview layout exactly — it is
   the spec), period picker, search, export button.
8. Origin parsing: user-agent parsing small util; MCP detection from request path/key
   type (API key sessions vs cookie vs SCIM token).

## Effort estimate

Large — the emission taxonomy and before/after capture are the real work. But the
plumbing seam is excellent, and a v1 covering writes + refusals + sign-ins is achievable
without before-values.
