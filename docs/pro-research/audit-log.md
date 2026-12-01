# Audit log per workspace

## Goal

Owners browse every significant action in their workspace: who did what, on which item,
when, from which client. Filters by person, action type, area, date. Retention per plan.

## Constraints and non-goals

- Capture passively through `setRequestTracker` + `onProjectEvent` — never instrument
  individual routes one by one; uninstrumented new routes then get captured for free.
- Audit writes must never block or fail the request being tracked — async insert, swallow
  errors (log to console). An audit outage must never take down the app.
- Never record secrets: redact passwords/tokens in request bodies before storing.
- Non-goal v1: export/CSV, alerting, tamper-proofing (hash chaining).

## What CE already has (verified)

- `setRequestTracker` — `apps/api/src/shared/request-tracker.ts:13` — fires after each
  non-webhook API request with route, params, body, status, authenticated user. Exact
  contract to be re-quoted at build.
- `onProjectEvent` — the same listener mechanism the webhook dispatcher uses
  (`apps/api/src/modules/webhooks/emit.ts:47`) — every domain event with actor, type, refs.
- UI spec: `AuditLogPreview.tsx` — a table with filter bar; i18n `sections.previews.auditLog`
  + god audit keys. Slot: owner-only workspace section + god section cross-link.
- Pagination pattern: cursor pagination helpers in `apps/api/src/shared/pagination.ts`.
- Retention pattern: `runtime/trace-retention.ts` — periodic sweep.

## What to build — tasks

### T1 — schema + capture

- Table `audit_event`: id, workspace_id null, actor_user_id null, action, target_type,
  target_id, metadata jsonb (redacted), client (web|mcp|scim|api|unknown), ip, created_at.
  Index (workspace_id, created_at desc), (actor_user_id, created_at).
- In pro/index.ts: install request tracker → map route+method to action names where
  possible, store interesting mutations only (POST/PATCH/DELETE — skip GETs except
  sign-in events); install project-event listener → store domain events.
- Sign-in capture: verify what better-auth exposes (open question 1).
- Done when: seed events appear in table during manual api exercise.

### T2 — api + retention

- `GET /workspaces/:id/audit-log` cursor-paged, filters: actor, action, area, from/to.
- Retention sweep: daily job deleting rows older than N days (config per instance env,
  default 90).
- Done when: api tests pass.

### T3 — UI

- Replace preview: filter bar + table per preview figures, cursor infinite scroll.
- Done when: browser walkthrough.

## Behavior rules

- R1: GET requests are not logged except authentication events.
- R2: events carry the workspace context of the target, not the actor — cross-workspace
  actions appear in the target's workspace log.
- R3: deletion of a user does not delete their audit rows (actor becomes a dangling id —
  render as "former user").
- R4: redaction list: password, token, secret, key fields at any depth of the body.

## Open questions

1. Sign-in capture → inspect better-auth hooks at T1; if none, log the POST to the
   sign-in routes via the request tracker (status 200 = success).
2. Client detection → check user-agent conventions in existing code; if nothing exists,
   use a simple heuristic (MCP/SCIM paths are distinguishable by route alone).

## Verification

Tests: mutation produces row, GET does not, redaction applied, filters correct, retention
sweep deletes only expired rows, listener errors don't affect requests.

## Effort and notes

Small-medium — under a week. Phase 3 with the other owner-audit features.
