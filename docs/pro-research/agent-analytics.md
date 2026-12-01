# Agent analytics — extra panels

## Goal

The agent analytics page gains the four panels the Pro upsell names: spending per project,
schedule breakdown, trigger breakdown, delegation breakdown. CE panels stay unchanged.

## Constraints and non-goals

- Do NOT fork the analytics page — extend via the `AgentAnalyticsExtras` slot
  (`ce/AgentAnalyticsExtras.tsx`) so upstream page edits keep landing.
- Same scope logic as CE panels — use `useAgentAnalyticsScope()` and match the
  workspace/team behavior exactly. No new scope machinery.
- Period semantics must match CE panels (the `days` param already in the endpoints).
- Non-goal v1: exporting, date-range pickers beyond CE's, per-panel filtering.

## What CE already has (verified)

- Raw data: agent spans (cost, tokens, timing per run) and run rows with trigger,
  schedule linkage, delegation tree. Everything the four panels need exists — nothing new
  to collect.
- Endpoints: `GET /teams/:teamId/agent-analytics` and
  `GET /workspaces/:id/agent-analytics` with `days` — add optional breakdown fields to
  the SAME responses (do not create new endpoints).
- Types: `AgentAnalyticsScope` union in `apps/web/src/lib/api/endpoints/agentAnalytics.ts`.
- Slot: `AgentAnalyticsExtras` mounted inside `AgentAnalyticsPanels` (workspace) and
  `AgentAnalyticsTeamPage` (team), currently null. Panel chrome to replicate:
  `AgentAnalyticsPreview.tsx` / `Panel` component.
- Scope behavior: team scope shows only project-triggered runs in that team (excludes
  scheduled/manual); workspace scope shows everything.

## What to build — tasks

### T1 — api breakdowns

- Extend both analytics endpoints with four breakdown blocks:
  - `perProject`: cost + tokens + run count grouped by project (top N + other)
  - `byTrigger`: grouped by trigger enum
  - `bySchedule`: grouped by agent_schedule (schedule name, runs, cost)
  - `byDelegation`: grouped by delegation edge (parent agent → child agent, runs, cost)
- Each block is optional/nullable so CE-shaped consumers never break. hmm — simpler:
  always return them, the fork UI owns both ends. Decide at build; do not break CE tests
  that assert response shape (check what agents tests assert first).
- Attribution questions → open questions below.
- Done when: api tests pass for both scopes.

### T2 — UI panels

- Implement `pro/AgentAnalyticsExtras.tsx` rendering four panels in the preview's Panel
  chrome: stacked bar / donut per preview figures (replicate exact chart types from
  `AgentAnalyticsPreview.tsx` — verify at build).
- Consume the extended endpoint fields; loading/empty states matching CE panels.
- Done when: browser walkthrough at both scopes.

## Behavior rules

- R1: delegation breakdown counts the child run cost under the parent→child edge, not
  double-counted as a standalone trigger.
- R2: schedule breakdown includes only schedule-triggered runs; a manual run of the same
  agent stays in its own trigger bucket.
- R3: team scope applies the same team-scope filtering as CE panels to every new panel.

## Open questions

1. How exactly are delegation edges stored (parent run id on child rows?) → read the
   agent_run schema at T1; group by that column.
2. Does the run row carry schedule_id for schedule triggers → same check; if only a
   trigger enum exists, attribution must come from span metadata — verify before choosing.

## Verification

Tests: breakdown sums equal the totals panel (conservation check — no run lost or double
counted), both scopes, empty data. Browser: panels render at workspace and team scope.

## Effort and notes

Small-medium — 2-4 days. Natural pair with agent budgets (same data machinery); ship
together in phase 2.
