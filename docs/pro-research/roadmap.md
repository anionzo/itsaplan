# Reimplementation roadmap

Ordering rationale: start with what is (a) small, (b) already half-built in CE, and
(c) unlocks other features. Every item is independent enough to ship alone.

## Phase 1 — quick wins, mostly wiring (days each)

### 1. Multi-workspace — easiest, highest unlock
CE already has the full data model and even the service functions:
- `createOwnWorkspace` and `transferWorkspace` in `apps/api/src/modules/workspaces/service.ts`
  are **fully implemented but mounted on no route** — comments say an edition that offers
  them "mounts its route here".
- The one-workspace limit is one variable: `ownedWorkspaceLimit = 1` in
  `apps/api/src/shared/limits.ts`, lifted with `setOwnedWorkspaceLimit(0)` (0 = unlimited).
- `listWorkspaces` already returns every workspace the user manages or holds a team in.

Work: mount `POST /workspaces` (+ transfer route), build create-workspace UI replacing
`WorkspaceRailActions` upsell popover, test access-model edges. No schema change.

### 2. SCIM per workspace — server done, UI only
- `setWorkspaceScim()` in `packages/auth/src/instance.ts` flips it on.
- All `/workspaces/:id/scim*` routes exist in CE, guarded by the `workspaceScim` macro.
- Work: workspace settings panel replacing `WorkspaceScimPreview`; skip
  `setScimEmailPolicy` until email-domains (phase 2) exists.

### 3. Schedules on issue events — small extension of existing machinery
- CE already has cron + state-change trigger types and the whole extension API:
  `setScheduleTypes` / `setScheduleOptionsCheck` / `setScheduleIssueFilter` /
  `queueScheduleRuns` in `apps/api/src/modules/agents/schedules/`.
- Work: add the four issue-event types (created, assigned, labeled, commented) firing on
  domain events, the issue filter, agent-loop protection (a change made by an agent
  starts no run), run caps. Replace `ScheduleDialog` with one that edits types/options.

## Phase 2 — medium features, self-contained (1–2 weeks each)

### 4. Email domains per workspace
Prerequisite for SSO and the SCIM email policy. Verified-domain model + verification
flow (DNS or email), feeding `setScimEmailPolicy` / `setInviteEmailPolicy` /
`setRegistrationEmailPolicy`.

### 5. Agent budgets
- Hooks exist: `setRunRefusal` (refuse before model spend) and `setRunAdmission` (defer).
- Meter over `agent_chat_usage` + `mastra_ai_spans` cost data (already stored).
- Budgets per workspace/team/project/person, period day/week/month.
- Workspace section replacing `WorkspaceAgentBudgetsPreview`.

### 6. HTTP tools
- `setToolSource` with key `http` (the exact key the CE stub names).
- Team-defined HTTP request tools: agent fills parameters or fixed values it never sees.
- Mandatory: outbound requests through `@repo/net` pinnedFetch (SSRF guard).
- UI replacing `ToolLockedCreateButton` / `useToolSources` stub.

### 7. Workspace dashboard
- Pure addition: aggregate routes over a workspace's teams (totals, scheduled runs next
  7 days, time logged, active teams, agent health) + page replacing
  `WorkspaceDashboardPreview`. No schema change beyond possibly caching.

### 8. Agent analytics extras
- Breakdowns by person/trigger/schedule/workflow over `mastra_ai_spans`
  (see `apps/api/src/modules/agents/runtime/analytics.ts` for how CE reads spans).
- Panels replacing `AgentAnalyticsExtras` (props `{scope, days}`).

## Phase 3 — big rocks (multi-week)

### 9. Audit log
- Nothing exists but the seams — biggest greenfield backend piece.
- New `audit_event` table (migration via our own migrations dir), emission through
  `setRequestTracker` (every request, before/after values need care) plus
  `onProjectEvent` for domain events; retention sweep patterned on trace-retention.
- Cursor-paged read routes; replace `GodAuditLogPage` and `WorkspaceAuditLogPreview`.

### 10. Forms
- New tables, permission extension (`setPermissionExtensions`), copy section
  (`setCopySections` so project copy/templates carry forms), public submission pages via
  the `PublicPage` slot, embed script, settings UI replacing `SettingsFormsPreview`.

### 11. SSO per workspace
- SAML + OIDC per workspace. Hardest auth work — `packages/auth/AGENTS.md` warns a
  per-workspace OIDC provider must not trust unverified domains: depends on
  email-domains (item 4). Sign-in UI slots `SignInExtras` / `SignInPage` exist.

### 12. Jira / Asana import
- `registerImportSource` in the worker + a `SourceReader` adapter per source — copy the
  Linear adapter pattern (`apps/worker`), api routes, web tabs replacing locked previews.
- Mostly volume work (field mapping), low architectural risk. Split into two projects.

### 13. Portal (help desk)
- Requests portal per workspace: emailed-code sign-in for outsiders, "my requests",
  reply-as-comment, email notifications both ways. New tables + public pages.
- Depends on email sending being solid; natural pair with Forms.

### 14. Agent workflows — flagship, largest
- Chain-of-agents canvas editor, review/fix loops (steps that send work back), triggers
  (issue event, cron, person, webhook), cancel/resume with step results kept.
- Backend builds on the schedule extension seam + run queue; frontend is a large canvas
  UI (React Flow or similar). Do last, when the team knows the codebase deeply.

## Cross-cutting infrastructure to build once, early

1. **Our extension composition root**: the CE repo composes the app in
   `apps/api/src/planner.ts` + `app.ts`. We need our own composition layer that calls all
   the `set*()` installers before the app serves — same as Pro does. Best shape: a new
   workspace package `@repo/pro` (name TBD) exporting `installExtensions()` called from
   `apps/api/src/index.ts` (dev) — planner.ts itself may need a small patch.
2. **Our migrations dir**: `BUILD_MIGRATIONS_DIR` env var — the migrate step applies our
   folder after the core's. Set it in `.env` from the start.
3. **Web `@/cloud` override**: rather than editing CE files for every UI slot, build our
   own cloud module replacing `src/ce` and point `CLOUD_UI_ENTRY` at it — same mechanism
   Pro uses. For dev, editing `src/ce/*` stubs directly is simpler; decide once the
   first feature lands.
4. **i18n**: new namespaces must go in every language — budget time for it, or accept
   English-only with fallback.

## License-enforcement note

We are not building license gating (that's Pro's business model, not ours). Our fork
just turns features on. If we ever distribute builds, AGPL requires source anyway.
