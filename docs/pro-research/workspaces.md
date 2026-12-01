# Multi-workspace

## Goal

Any person can create additional workspaces (not just the one personal workspace from
sign-up), transfer ownership of a workspace to another admin, and see exactly the
workspaces they manage or hold a team in. Verified against code 2026-12-01.

## Constraints and non-goals

- Never patch `packages/db` schema files — the schema already supports everything.
- Do not modify `createOwnWorkspace`/`transferWorkspace` — they are complete; mount
  routes on them.
- Do not build workspace invites, cross-workspace search, or per-workspace billing.
- Do not change `ensurePersonalWorkspace` — it already only fires when the user owns
  zero workspaces and never conflicts.
- Do not rename Pro upsell i18n keys; add new keys alongside (`createDialog*`).
- AGPL constraint: this feature is trivially reimplementable; never copy Pro code.

## What CE already has (verified)

- `createOwnWorkspace(current: AuthUser, name: string): Promise<number>` —
  `apps/api/src/modules/workspaces/service.ts:311-322`. Complete, **mounted on no
  route**. Tx: row-locks user, re-checks `workspaceCreation`, throws 403 on
  `'restricted'`, 409 'You already own a workspace' on `'limit'`. Returns workspace id.
  Delegates to `createWorkspace` (`packages/db/src/workspace.ts:16-26`) which inserts
  workspace + `workspace_manager` row with role `'owner'`.
- `transferWorkspace(workspaceId, ownerId, toUserId): Promise<void>` —
  `service.ts:393-428`. Complete, unrouted. Target must already be an **admin** of the
  workspace (404 otherwise); enforces owned limit on target unless god; owner→admin,
  target→owner in one tx.
- `workspaceCreation` (`service.ts:292-309`) refuses: agent bots, non-god when
  `personalWorkspaces` off (`'restricted'`), `limit > 0 && owned >= limit` (`'limit'`).
- `setOwnedWorkspaceLimit` — `apps/api/src/shared/limits.ts:72-82`; `0` = unlimited.
- Existing routes in `modules/workspaces/index.ts` — table in the verification notes
  below; no create route (comment at L47-52 names this design).
- Schema complete: `workspace` + `workspace_manager` (`schema/app.ts:54-94`). Name
  validation to mirror: `t.String({minLength: 1, maxLength: 60})`.
- Web: `WorkspaceRailActions` consumed in exactly 2 places (`WorkspacesRail.tsx:57`
  tile, `ProjectSwitcherNav.tsx:58` row), both via `@/cloud`. No `createWorkspace`
  client function exists in `lib/api/endpoints/workspaces.ts` — write it.
- Dialog pattern to copy: `features/teams/components/NewTeamModal.tsx` (Modal, Input
  aria-invalid, Enter-to-submit with isComposing guard, `ms-auto` footer).
- i18n keys present: `teams.workspace.create` = "New workspace".

## What to build — tasks

### T1 — extension install + routes

- Files: create `apps/api/src/pro/index.ts` (the fork extension root — see
  [architecture.md](architecture.md)); create `apps/api/src/pro/workspaces.ts`;
  modify `apps/api/src/app.ts` (+1 line `import './pro';` in the import block);
  test `apps/api/src/pro/__tests__/workspace-create.test.ts`.
- In `pro/index.ts`: `setOwnedWorkspaceLimit(0)`, gated on `NODE_ENV !== 'test'`
  (architecture.md explains why — CE tests assert the CE default).
- Routes in `pro/workspaces.ts` (mounted via `planner.use(...)` in pro/index.ts):
  ```
  POST /workspaces               body { name: string(1..60) } → 201 WorkspaceDTO
  POST /workspaces/:workspaceId/transfer  body { userId: string } → 204
  ```
  Follow `modules/workspaces/index.ts` conventions: `workspaceOwner` guard on transfer,
  `set.status = 201` on create, `noContent()` on transfer, error map from
  `shared/responses.ts`. POST /workspaces needs no guard beyond session — any user may
  create (workspaceCreation decides).
- Done when: tests in Verification pass.

### T2 — web client + create dialog

- Files: modify `apps/web/src/lib/api/endpoints/workspaces.ts` (+`createWorkspace`,
  +`transferWorkspace`); modify `apps/web/src/services/workspaces.service.ts`
  (+mutation hooks); create `apps/web/src/pro/index.ts` overriding
  `WorkspaceRailActions` (see architecture.md for the CLOUD_UI_ENTRY setup — dev shell
  needs the env var).
- `createWorkspace` client: `POST /workspaces` → returns the created workspace;
  invalidate `qk.workspaces` on success, navigate into the new workspace.
- `WorkspaceRailActions` replacement: same `{ variant?: 'tile' | 'row' }` props, same
  tile/row buttons, but the click opens a create dialog (copy NewTeamModal) instead of
  the upsell popover. Toast on success per web AGENTS.md rules.
- i18n: add `teams.workspace.createDialog*` keys in every locale file (en first;
  check which locales exist — keys must be added to all, per web AGENTS.md).
- Done when: create a workspace from the rail in the browser; it appears and is
  navigable; typecheck+lint pass.

## Behavior rules and edge cases

- R1: creator becomes `owner` of the new workspace; it appears in their rail
  immediately.
- R2: transfer target must already be an admin — never auto-promote (404 semantics).
- R3: after delete/transfer leaving a user with zero workspaces, the next request
  recreates a personal one when `personalWorkspaces` is on — this is correct, keep it.
- R4: `personalWorkspaces` off + non-god: `workspaceCreation` answers `'restricted'`.
  Decision: our fork keeps this semantics — an instance that disabled personal
  workspaces does not want self-service creation; god can still create. Document in
  the feature notes, do not bypass the check.

## Open questions

1. Does the god-mode users list render several workspaces per user correctly?
   → Check `apps/api/src/modules/god` users listing before shipping T1; if it renders
   only one, that's cosmetic — ship anyway, file a follow-up.
2. 409 message 'You already own a workspace' is singular. If limit is later set to
   N>1 the message is wrong but harmless — accept as-is; do not patch upstream text
   for this.

## Verification

```bash
cd apps/api && bun test --env-file=../../.env.test src/pro/__tests__/workspace-create.test.ts
bun run typecheck && bun run lint
```

Tests (behavior-named):
- creating a workspace makes the creator its owner and lists it in GET /workspaces
- empty name → 400; over-60 chars → 400
- agent bot creation → 403
- two concurrent creates both succeed (limit is 0) — regression: row lock doesn't serialize wrongly
- transfer to admin succeeds and swaps roles; transfer to non-admin → 404; transfer by non-owner → 403
- transfer to a god user exempt from limit
- list isolation: member of teams in workspace A + owner of B sees both, `role: null` on A

## Permissions (verified while implementing)

| Action | Who | Enforcement |
| --- | --- | --- |
| Create workspace | Any person; never an agent bot; god-only while `personalWorkspaces` off | `workspaceCreation` in the service — no route guard |
| Transfer workspace | Workspace owner only; target must already be an **admin** of it | `workspaceOwner` guard macro + service 404 |
| Add/remove admins | Owner only | `workspaceOwner` guard (CE routes) |
| Create teams in it | Per workspace `teamCreation` setting (owner / managers / members) | CE `createTeam` — `canCreateTeam` in the list DTO |
| Reach its projects/teams without membership | Owner + admins, rows carry `via: 'workspace'` | CE access model, unchanged |

- Agent bots: refused at `workspaceCreation` — the `ai_agent` row check, not a flag on user.
- The god role does NOT bypass workspace ownership checks — owners bypass the permission
  matrix, god does not (api AGENTS.md rule).
- UI gap closed in the fork: transfer action lives in the managers section, owner-only,
  target picker limited to current admins (the service 404s anyone else).

## Effort and notes

Small — 1–2 days including tests. Backend logic complete upstream; work is routing +
one dialog. Do this feature first: it exercises the whole fork machinery (pro/index.ts,
CLOUD_UI_ENTRY dev flow) on the smallest possible surface.
