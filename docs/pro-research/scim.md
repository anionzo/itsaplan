# SCIM per workspace

## Goal

A workspace owner connects their identity provider (Okta/Entra/Authentik) to provision
people into their workspace: the IdP adds/removes members and grants project access
through its groups. Verified against code 2026-12-01 — **this is the cheapest Pro
feature: server done, UI components done, one flag + one wrapper component missing.**

## Constraints and non-goals

- Never touch `modules/scim/` server logic — it is complete and correct for both scopes.
- Do not copy the god-mode SCIM page — it renders the *same* workspace-parametric
  components the workspace panel must reuse (`GodScimPage.tsx` is a 23-line wrapper).
- Do not build the email-domain policy (`setScimEmailPolicy`) in this feature — that is
  the email-domains spec; scope it out here.
- Do not modify the `ce/` stub files in place — the override goes in `apps/web/src/pro/`
  per [architecture.md](architecture.md).
- Non-goal: SCIM user→group embedded-attribute edge cases beyond what CE already handles.

## What CE already has (verified)

**Server — everything:**
- `setWorkspaceScim(on = true)` — `packages/auth/src/instance.ts:541-549`. Until flipped,
  `verifyScimToken` returns null for workspace tokens (`instance.ts:648-656`) — tokens
  are dead, so order matters not.
- All six routes exist, guarded by the `workspaceScim` macro (`shared/guards.ts:383-399`:
  non-manager 404, flag off 403, non-owner 403):
  - GET `/workspaces/:id/scim` → `{enabled, hasToken, tokenPrefix, baseUrl}`
  - PATCH `/workspaces/:id/scim` `{enabled}` — 400 'Generate a SCIM token first' when
    enabling without token; flips trigger `reconcileWorkspaceGrants`
  - POST `/workspaces/:id/scim/token` → `{token}` once in clear; rotation invalidates old
  - GET `/workspaces/:id/scim/groups` → groups + memberCount + mappings
  - PUT `/workspaces/:id/scim/groups/:groupId/mappings` `{mappings: [{projectId, role, roleId}]}`
  - GET `/workspaces/:id/scim/projects` → mappable projects + roles
- Semantics implemented: deactivation drops the person's rows in that workspace only
  (`dropWorkspaceMemberships`, `teams/service.ts:1146+`); sole-owned teams/projects pass
  to the workspace owner; deprovisioning the workspace owner or god → 409
  (`scim/service.ts:213-228`); workspace provider never writes `user.active`
  (`service.ts:284,323`); instance group mappings grant nothing in a workspace with its
  own SCIM once enabled+token'd (`mappings.ts:186-202`); workspace SCIM creates accounts
  even with `registration: 'closed'` (`service.ts:49-52`).

**Web — everything except the section wrapper:**
- `apps/web/src/features/teams/components/workspace/scim/` — complete parametric
  components: `WorkspaceScimSettings` (`{workspaceId: number | null; settings}`),
  `WorkspaceScimGroupList`, `GroupItem`, `GroupMappingDialog`, `MappingRow`,
  `TokenDialog`. God mode uses them with `workspaceId={null}`.
- Client functions exist (`lib/api/endpoints/workspaces.ts:127-157` via
  `scimPath(workspaceId)`); react-query hooks exist
  (`services/workspaces.service.ts:90-138`).
- All i18n keys exist in en (`teams.workspace.scim*`, `teams.json:838-884`).

## What to build — tasks

### T1 — flip the flag

- Files: modify `apps/api/src/pro/index.ts` (created in the multi-workspace feature —
  if not present, create per architecture.md).
- One line: `setWorkspaceScim(true)` inside the `NODE_ENV !== 'test'` gate.
- Done when: `GET /workspaces/:id/scim` answers 200 for an owner, 403 for an admin,
  404 for a non-manager (test).

### T2 — the section wrapper component

- Files: create `apps/web/src/pro/WorkspaceScimSection.tsx`; modify
  `apps/web/src/pro/index.ts` — override `useWorkspaceSections` so the owner-only
  `scim` entry uses the new component instead of `WorkspaceScimPreview` (copy the CE
  stub's section list verbatim and swap one Component field — the stub is
  `ce/useWorkspaceSections.ts`, read it first).
- The component (routing already passes `workspaceId` via
  `WorkspaceExtraSectionPage.tsx:26`):
  ```tsx
  export default function WorkspaceScimSection({ workspaceId }: { workspaceId: number }) {
    const t = useTranslations('teams.workspace.scim');
    const settings = useWorkspaceScimQuery(workspaceId).data;
    if (!settings) return <ListSkeleton rows={5} rowClassName="h-12" />;
    return (
      <SectionPageView title={t('title')} description={t('description')}>
        <WorkspaceScimSettings workspaceId={workspaceId} settings={settings} />
      </SectionPageView>
    );
  }
  ```
  (verify the exact skeleton/section components against the god page before writing).
- Done when: a workspace owner opens workspace settings → SCIM, generates a token,
  copies the base URL, enables provisioning — all in the browser.

## Behavior rules (mirror exactly — they are load-bearing semantics)

- R1: a workspace provider decides who is in the workspace, not who has an account —
  it never writes `user.active`; deactivated users keep signing in, they just lose
  workspace membership.
- R2: the workspace owner is refused deprovisioning (409) — they receive hand-me-downs.
- R3: once a workspace has its own SCIM (enabled AND token generated), the instance's
  group mappings grant nothing there.
- R4: token format `scim_<workspaceId>_<secret>` — the id is read off the token, so a
  token never opens another workspace.

## Open questions

1. Do non-en locales carry the `teams.workspace.scim` keys? → Check each
   `messages/<locale>/teams.json` before T2; if missing, the keys fall back to en —
   acceptable for v1, file a follow-up; do not block shipping.
2. Group-mapping `roleId` semantics for project default roles → the API is typed and
   the UI already drives it correctly; no action, just don't hand-roll the dialog.

## Verification

```bash
cd apps/api && bun test --env-file=../../.env.test src/pro/__tests__/workspace-scim.test.ts
bun run typecheck && bun run lint
```

Tests (behavior-named):
- flag on: owner 200 / admin 403 / non-manager 404 on all six routes
- provisioning a user with a workspace token lands them in the workspace's teams; the
  account exists even with `registration: 'closed'`
- deactivating removes only that workspace's rows; other workspaces untouched
- sole-owned project passes to the workspace owner on deprovisioning
- deprovisioning the workspace owner → 409
- instance group mappings stop granting once workspace SCIM is enabled+token'd
- enable without token → 400
- a workspace token never operates on another workspace

## Permissions

| Action | Who | Enforcement |
| --- | --- | --- |
| Set up workspace SCIM (enable, rotate token, group mappings) | Workspace **owner** only — not admins | `workspaceScim` macro: `requireWorkspaceManager` + role must be owner + `isScimPerWorkspace()` (guards.ts:383) |
| Call the SCIM API (provision users/groups) | The identity provider, bearer token | Token per workspace in `app_secret` — no session |
| Instance SCIM | god mode only | existing CE god routes, unchanged |

- A `project_member`/`team_member` row with `source: 'scim'` is **refused for edit or
  removal** (409) — the next sync would undo it. Team member rank CAN be changed; the
  sync then leaves the row alone.
- The IdP decides who joins the workspace — provisioning bypasses invites entirely.
- Agents never get SCIM-provisioned (bot users are not people).

## Effort and notes

**Smallest feature on the board** — half a day of wiring plus tests. Ship it first or
second (with multi-workspace). The only real cost is the integration-test coverage.
