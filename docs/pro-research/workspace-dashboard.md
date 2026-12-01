# Workspace dashboard

## Goal

Workspace owners see one overview page: summary counts, agent activity, scheduled runs,
time logged, issue flow, active projects/teams. Pure addition — no CE behavior changes.
Verified 2026-12-01.

## Constraints and non-goals

- Component receives ONLY `{workspaceId}` — `WorkspaceExtraSectionPage.tsx:26` passes
  nothing else. All data comes from queries keyed by workspaceId.
- Section entry MUST keep id `dashboard`, first position in `overview` group, icon
  LayoutDashboard — CE already inserts it there; replace only the Component.
- Access: owner+admin — use the `workspaceManager` macro, matches the settings context.
- Non-goal v1: live refresh (no workspace scope exists in the revision engine; simplest
  is none), customizable layout, per-block date pickers.

## What CE already has (verified, exact)

- UI spec: `WorkspaceDashboardPreview.tsx` — exact layout: summary strip (4-col grid:
  teams, projects, people, agents + 2-col: open issues, storage) then 12-col block grid:
  agents (span 7, 30 daily bars), schedules (5, 5 rows), time logged (7, 30 bars),
  issue flow (5, 5 bars), active projects (7, 5 rows), active teams (5, 5 rows).
- Endpoint pattern: `GET /workspaces/:workspaceId/agent-analytics`
  (modules/agents/core/index.ts:472-491) — `workspaceManager: true` macro, `standing`,
  `workspaceScope(workspaceId)` helper lists team ids. Analytics aggregation is raw sql
  with date_trunc — modules/analytics is "the only place in the API that uses GROUP BY".
- Data availability per figure:
  - teams/projects/people/agents/open-issues counts — trivial COUNTs; open issues needs
    join to projectColumn state types. People count: decide dedup rule (open question 1).
  - storage — `workspaceStoredBytes(workspaceId)` EXISTS in packages/db/src/domains/storage.ts:164
  - agents block — `getAgentAnalytics` already workspace-capable (teamIds +
    workspaceScope), tokens/cost/runs per day. Internal agents only; `agent_run` table
    covers all agents but no cost — decide per block (open question 2).
  - scheduled runs — `agent_schedule.next_run_at` NOT NULL only for type cron;
    `WHERE type='cron' AND status='active' AND next_run_at < now()+7d` — only the NEXT
    single occurrence exists, no expansion of repeated occurrences.
  - time logged — `issue_worklog` table exists (minutes, spent_on, user); gated per
    project by `project.time_logging_enabled` — only enabled projects have data.
  - issue flow — per-project precedent `getThroughput`/closings in analytics/service.ts:32-45.
  - active projects/teams — NO direct source: `revision` table is opaque counters with
    no timestamps by design; derive MAX(created_at) from `issue_activity` joined through
    issue/initiative. Must be built as aggregate.

## What to build — tasks

### T1 — aggregate endpoint

- `GET /workspaces/:workspaceId/dashboard` — one endpoint returning all blocks (single
  round-trip; blocks have no independent use). Compose from the data sources above.
- Done when: api tests pass — counts correct across multi-team fixtures, empty workspace
  returns zeros/nulls not errors.

### T2 — web component

- `pro/WorkspaceDashboard.tsx` replicating the preview layout exactly with real figures;
  react-query hook + endpoints file per web conventions.
- Register via pro `useWorkspaceSections` — keep id/position.
- Done when: browser walkthrough.

## Behavior rules

- R1: empty/zero data renders the block with zeros — never hide blocks, layout is stable.
- R2: archived projects excluded everywhere except storage.
- R3: schedules block lists upcoming runs ordered by next_run_at, max 5 rows per preview.

## Open questions

1. People-count dedup → count distinct users across all team memberships of the
   workspace; verify against what "people" means in the workspace members page at build.
2. Agents block data source → use `getAgentAnalytics` (has cost, internal-only) for
   consistency with the analytics page; note the external-agents gap, do not build a
   parallel pipeline.

## Verification

Tests: fixture with 2 teams/3 projects — counts, storage sum, worklog aggregation, flow
bars. Browser: full page render.

## Permissions

| Action | Who | Enforcement |
| --- | --- | --- |
| Read the dashboard | owner + admins | `workspaceManager` macro — matches the settings context it lives in |

- Members without manager standing never see it: the section only exists in the
  workspace settings nav, which already renders for managers only.
- Data the dashboard aggregates crosses project boundaries of the whole workspace —
  acceptable because owner+admins already reach every project via `via: 'workspace'`.
  No new data exposure beyond that standing.

## Effort and notes

Small-medium — under a week. Phase 2/3 border; independent of everything else.
