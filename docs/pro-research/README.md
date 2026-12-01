# Pro features — research and reimplementation plan

This folder is our own working documentation (fork owner: anionzo). It studies how the
closed-source Pro edition of It's a Plan works, and plans how we reimplement equivalent
features in this fork. Nothing here is upstream documentation.

## Legal frame (AGPL-3.0)

- The whole public repo is AGPL-3.0. We may copy, modify and run it.
- Any derivative we distribute — including offering it as a network service — must stay
  AGPL-3.0 and offer its source to users.
- The Pro source is **not in this repo and not public**. We never copy Pro code; we write
  our own implementation against the extension seams CE exposes. Our code is ours.
- Pro license terms (for reference): $240/yr or $24/mo, flat per instance (1 domain),
  unlimited seats. Their key is entered in god mode → License; without a key Pro images
  run as Community. No data is deleted when a license ends.

## How the open-core split works

The Pro build is a private repo that **nests this repo as a vendor directory** and
extends it through seams the CE code deliberately exposes:

### Web seams

- `@/cloud` import alias → `apps/web/src/ce/index.ts` in this repo (stubs). A build sets
  `CLOUD_UI_ENTRY` (env at build time, wired in `apps/web/next.config.ts` as a turbopack
  resolveAlias) to point the alias at its own module exporting the same names.
- The stub module exports the full surface a build can replace:
  `proEdition`, `godSections`, `startupScreens`, `useWorkspaceSections`,
  `useProjectSettingsSections`, `useImportSources`, `useToolSources`, `useCopySections`,
  `AgentAnalyticsExtras`, `BrandMark`, `BrandPanel`, `GodSectionExtras`, `NoTeamStart`,
  `PublicPage` (/p/<path> public pages — the forms/portal hook), `ScheduleDialog`,
  `ShellNotice`, `SidebarFooterAction`, `SignInExtras`, `SignInPage` (/login/<name> per
  workspace — the SSO hook), `WorkspaceRailActions`, `WorkspaceSectionExtras`,
  `cloudMessages`/`loadCloudMessages` (extra i18n keys).
- Upsell surfaces in CE: `NeedsProLink`, `UpgradeToProButton`, locked previews
  (`*Preview` components) — these double as the best written spec of what Pro does.

### API / backend seams

- `setCopySections()` — `apps/api/src/modules/projects/copy-extension.ts`: a mutable
  registry a build fills with extra project-copy sections.
- `setWorkspaceScim()` — per-workspace SCIM providers; routes exist in CE but answer 403
  unless a build turns them on (`docs/dev/auth.md`).
- `setScimEmailPolicy` — restricts provisioned addresses to verified workspace domains.
- `setLimitsProvider` — workspace run/concurrency ceilings.
- `setToolSource` / `setExtraIntegrations` — custom agent tool sources (HTTP tools hook).
- Extension-registered agent schedule types (#503) and the internal-agent run-refusal
  hook (#557) — the budget-enforcement hook.
- Webhook event list extension (#888).
- `BUILD_MIGRATIONS_DIR` — `.env` var: a folder of a build's own migrations applied
  after the core's. This is how Pro adds its tables without forking `packages/db`.
- Brand/sidebar slots (#658), sign-in extras.

### Delivery

- Pro ships as Docker images `ghcr.io/croffasia/itsaplan-pro-{api,web,worker,bot}`,
  same database as CE, in-place upgrade (`docker-compose.pro.yml`).
- In the Pro image the api binary is `./pro-api` and migrations run from
  `vendor/itsaplan/packages/db` — confirming the nested-vendor architecture.

## The features

Detailed per-feature pages:

| Feature | Page | Effort | Value |
| --- | --- | --- | --- |
| Multi-workspace | [workspaces.md](workspaces.md) | medium | high — unlocks org-scale use |
| Audit log | [audit-log.md](audit-log.md) | large | high for teams/compliance |
| Agent workflows | [workflows.md](workflows.md) | very large | high — flagship AI feature |
| Schedules on issue events | [schedules.md](schedules.md) | medium | high automation value |
| Agent budgets | [agent-budgets.md](agent-budgets.md) | medium | medium |
| Agent analytics extras | [agent-analytics.md](agent-analytics.md) | medium | medium |
| Workspace dashboard | [workspace-dashboard.md](workspace-dashboard.md) | medium | medium |
| SSO per workspace | [sso.md](sso.md) | large | enterprise-only |
| SCIM per workspace | [scim.md](scim.md) | medium — half exists in CE | enterprise-only |
| Email domains per workspace | [email-domains.md](email-domains.md) | small | needed by SSO/SCIM |
| HTTP tools | [http-tools.md](http-tools.md) | medium | high for agent power |
| Jira + Asana import | [imports.md](imports.md) | large each | adoption lever |
| Forms | [forms.md](forms.md) | medium | help-desk use case |
| Portal | [portal.md](portal.md) | large | help-desk use case |
| sidebar | — | not a feature: CE upsell slot, nothing to build | — |

Not a Pro feature, specced here anyway:

| Addition | Page | Effort | Value |
| --- | --- | --- | --- |
| Vietnamese language | [vietnamese-language.md](vietnamese-language.md) | small wiring + bulk translation | high for vi users — upstreamable |

Suggested order and reasoning in [roadmap.md](roadmap.md).
