# SCIM per workspace

Pro spec: workspace owners connect their own IdP (Okta/Entra/Authentik) to provision
people into the workspace. CE ships a complete **instance-level** SCIM 2.0 server;
per-workspace providers are the Pro addition — and the server side is already built.

## What CE already has

- Full SCIM 2.0 server at `/scim/v2` (`apps/api/src/modules/scim/`, ~475 lines):
  Users + Groups CRUD, PATCH incl. Okta path-filter form, `eq` filtering, discovery
  endpoints. Tables `scim_user`/`scim_group`/`scim_group_member`/`scim_group_mapping`
  exist in `packages/db/src/schema/scim.ts`.
- Token verification already distinguishes instance vs workspace providers:
  `verifyScimToken` resolves a provider with `workspaceId` null (instance) or a
  workspace id; workspace tokens are `scim_<workspaceId>_<secret>` stored under
  `app_secret` key `workspace.<id>.scim`.
- **All workspace routes exist**: `/workspaces/:id/scim*` (settings, token rotation,
  groups, group mappings, mappable projects) — `apps/api/src/modules/workspaces/index.ts:175-283`.
  They answer 403 only because of the `workspaceScim` macro (`shared/guards.ts:383-399`)
  which checks the `workspaceScim()` flag.
- Workspace-provider semantics implemented server-side: deactivation drops the person's
  team/project rows in that workspace (`dropWorkspaceMemberships`), sole-owned
  teams/projects pass to the workspace owner, instance group mappings grant nothing in a
  workspace with its own SCIM.
- The flip switch: `setWorkspaceScim(on = true)` — `packages/auth/src/instance.ts:543`.

## What is missing (= the work)

1. **Turn it on**: one line in our extension install — `setWorkspaceScim()`.
2. **Workspace settings UI**: replace `WorkspaceScimPreview` (slot in
   `ce/useWorkspaceSections.ts` — owner-only, group 'settings') with the real panel:
   enable/disable, token display + rotation, group→project mappings editor.
   The god-mode SCIM pages are the design/reference to copy — same concepts, instance-wide.
3. **Email policy** (optional, depends on email-domains feature): `setScimEmailPolicy`
   restricting provisioned addresses to the workspace's verified domains.
4. Tests: provision/deactivate user via workspace token, group mapping sync,
   deprovisioning refusal for the workspace owner (409), instance-vs-workspace isolation.

## Semantics to mirror exactly (docs/dev/scim.md)

- A workspace provider decides **who is in the workspace, not who has an account** — it
  must not write `user.active`; nothing refuses sessions.
- The workspace owner is refused deprovisioning (409) — they receive handed-down ownership.
- Once a workspace has its own SCIM, the instance's group mappings grant nothing there.

## Effort estimate

Small-medium — the server is done; mostly a settings UI + wiring + tests. Cheapest
"enterprise" feature we can ship.
