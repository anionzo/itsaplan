# Workspace dashboard

Pro spec: one overview page for workspace owner+admins — "Know how every team is doing
without asking for updates."
- Summary strip: Teams, Projects, People, AI agents, Open issues, Storage used.
- AI agents last 30 days: runs, success %, last failure with agent name and error (bar chart).
- Scheduled runs next 7 days with time-to-next-run and upcoming items.
- Time logged last 30 days with daily average.
- Issue flow.
- Active projects / Active teams tables — projects, members, last activity ("which teams
  went quiet").

UI spec source: `apps/web/src/features/teams/components/workspace/preview/WorkspaceDashboardPreview.tsx`
— exact layout: summary strip then 6 blocks in a 12-col grid (agents span-7, schedules
span-5, time span-7, flow span-5, projects span-7, teams span-5).

## What CE has

- All underlying data: teams/projects/memberships, `agent_run` + traces, schedules with
  `nextRunAt`, time-logged entries (check the time-tracking feature — work logs exist
  per the Jira import spec), storage usage (attachments metadata + RustFS usage).
- The slot: first workspace section `{ id: 'dashboard', icon: LayoutDashboard,
  group: 'overview' }` before core sections in `useWorkspaceSections`. Component type:
  `ComponentType<{ workspaceId: number }>`, routed automatically via
  `/workspaces/[workspaceId]/[section]` catch-all.
- Per-project dashboards exist (11 widget types) — widget rendering components and
  aggregate queries may be reusable; check `apps/api/src/modules/dashboards` and
  `apps/web/src/features/dashboards` for what to reuse.

## Implementation plan

1. API: `GET /workspaces/:id/dashboard` returning all figures in one round trip (the
   page is a read-only aggregate — one endpoint keeps it simple). Compose from service
   functions per block so each can be tested alone.
2. Storage figure: sum attachment sizes in the workspace's projects (DB metadata), or
   read the object store usage if tracked.
3. "Active teams/projects" — last activity = max over issue/comment/document writes;
   check the revision engine (`docs/dev/revision-engine.md`) for existing
   last-activity counters before writing new queries.
4. Web: implement the section component copying the preview layout exactly, feeding real
   data with react-query. Reuse chart components from the project dashboards feature.
5. Access: owner+admins (`workspace.role`), read-only — no new permissions.

## Effort estimate

Medium — no schema, no permissions, no mutations. The most "pure fun" feature: aggregate
queries + a pretty page. Good second or third feature after multi-workspace.
