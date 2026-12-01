# Multi-workspace

Pro spec: unlimited workspaces on one license — "Each has its own admins, and people see
only the workspaces they're in." CE allows exactly one per person.

## What CE already has (most of the work)

- Full multi-workspace data model: `workspace` + `workspace_manager` tables
  (`packages/db/src/schema/app.ts`), roles owner/admin, workspace roles reaching every
  team/project (`via: 'workspace'`).
- `createOwnWorkspace` — `apps/api/src/modules/workspaces/service.ts:311` — fully
  implemented, **mounted on no route**. Takes a user row lock, checks
  `workspaceCreation()`, calls `createWorkspace`.
- `transferWorkspace` — `service.ts:393` — same, complete but unrouted.
- `deleteWorkspace` handles the edge "owner left with no workspace gets a fresh personal one".
- `listWorkspaces` returns all workspaces the user manages or holds a team in — the web
  rail already renders several.
- The limit is one variable: `let ownedWorkspaceLimit = 1` in
  `apps/api/src/shared/limits.ts:74-82`, liftable with `setOwnedWorkspaceLimit(0)`.
- Personal workspace auto-creation: `ensurePersonalWorkspace` in `packages/auth` runs on
  sign-up and per request, gated by the `personalWorkspaces` auth setting.

## What Pro does (evidence)

`setOwnedWorkspaceLimit` is the seam; `ce/WorkspaceRailActions.tsx` is the upsell slot —
on CE the "+" button opens a popover linking to the Pro page; in Pro it creates a
workspace.

## Implementation plan

1. Backend:
   - Call `setOwnedWorkspaceLimit(0)` (or a configurable N) in our extension install.
   - Mount `POST /workspaces` on `createOwnWorkspace` in a new module `.use()`d in our
     composition layer (do not patch `modules/workspaces/index.ts` — keep upstream diff
     minimal; but pragmatically a small patch there is also fine, decision at build time).
   - Mount `POST /workspaces/:id/transfer` (or similar) on `transferWorkspace`.
   - Validate: workspace name required; creator becomes owner.
2. Frontend:
   - Replace `ce/WorkspaceRailActions.tsx` behavior: the "+" opens a create dialog
     (name input) instead of the upsell popover.
   - Workspace settings already exist per workspace — nothing new needed there.
3. Edge cases to test (see `docs/dev/access-model.md`):
   - A person in several workspaces sees only theirs in the rail.
   - `personalWorkspaces` off + multi-workspace: sign-up makes none, user creates one.
   - Leaving/deleting: sole owner deletion path, fresh personal workspace creation.
   - God mode users list already handles several workspaces per user? verify.

## Files

- `apps/api/src/modules/workspaces/service.ts` (createOwnWorkspace L311, transferWorkspace L393, workspaceCreation L292)
- `apps/api/src/modules/workspaces/index.ts` (comment at L48-50: "No route creates one…")
- `apps/api/src/shared/limits.ts` (ownedWorkspaceLimit L74-82)
- `apps/web/src/ce/WorkspaceRailActions.tsx` (upsell slot)
- `packages/auth/src/index.ts` (ensurePersonalWorkspace L478-525)
- `docs/dev/access-model.md` (workspace semantics)

## Effort estimate

Small — the backend logic exists; mostly routing + one dialog + tests. Good first feature.
