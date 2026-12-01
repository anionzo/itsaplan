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
- Non-goal v1: alerting, tamper-proofing (hash chaining). Export IS in scope — the
  preview toolbar shows it; CSV export of the filtered view.

## What CE already has (verified)

- VERIFIED tracker contract (request-tracker.ts, 99 lines): two-phase — tracker called
  in onBeforeHandle BEFORE access guards (can read pre-mutation state!), returns a finish
  callback receiving {status, user, value}. ERRORS ARE TRACKED (onError feeds finish with
  the error status) — this is how "Tried to delete a project → Denied" entries happen,
  which the onboarding art explicitly shows. Tracker exceptions never fail requests —
  the safety requirement is already structural. No in-repo consumer exists: pure seam.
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
- VERIFIED UI spec: preview toolbar has search + period filter + EXPORT (export is in
  scope, correcting the non-goal) — columns time/actor/action/where/from. Both god AND
  workspace scopes use the same shape; god section already routed in ce/godSections.ts
  (group 'security', icon ScrollText, catch-all /god/[section] needs no route file).
  CE lists the workspace section in group 'history' for ALL roles — decide whether the
  real one is owner-only (open question).
- SIGN-IN GAP: databaseHooks.session.create.before (packages/auth/src/index.ts:960-978)
  is the single funnel every method passes — but the METHOD is not visible there, and
  extendAuth cannot extend databaseHooks. Capture needs a fork extension of extendAuth
  (same edit SSO needs — share it). Session rows carry ipAddress+userAgent but are
  deleted on sign-out — copy into audit rows at creation.
- `onProjectEvent` covers ONLY project issue/comment/run events — member/role/settings/
  invite actions have no events. The request tracker is the catch-all for those.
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

1. VERIFIED: no shared cursor-pagination helper — copy the issue-feed keyset pattern
   (modules/issues/activity.ts:160, cursor (created_at,id), fetch limit+1).
2. VERIFIED: no user-agent parsing anywhere in the repo — store the raw UA string and
   derive client type from request shape (api-key header, MCP OAuth token, SCIM bearer,
   session cookie); requestUser in shared/auth-context.ts:57 is the credential funnel.
3. Workspace section gating → CE lists audit-log in 'history' for all roles; audit data
   is owner-sensitive — make the real one owner+admin only, matching workspaceManager.

## Verification

Tests: mutation produces row, GET does not, redaction applied, filters correct, retention
sweep deletes only expired rows, listener errors don't affect requests.

## Permissions

| Action | Who | Enforcement |
| --- | --- | --- |
| Read the workspace audit log | owner + admins — correcting the CE preview, which lists it for all roles; audit data is owner-sensitive | `workspaceManager` macro |
| Read the instance audit log | god only | god guard |
| Export | same as read | same route |

- The actor of an event is whoever acted — including agents (resolved via the ai_agent
  row, same as `resolveActor` does for project events).
- Audit rows are never editable or deletable through any API — append-only by design;
  only the retention sweep deletes.

## Effort and notes

Small-medium — under a week. Phase 3 with the other owner-audit features.
