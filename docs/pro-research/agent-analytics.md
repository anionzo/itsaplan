# Agent analytics — extra panels

## Goal

The agent analytics page gains the six panels the Pro preview names: byPerson, byTrigger,
bySchedule, byWorkflow, tools, latency. CE panels stay unchanged.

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

- Extend both analytics endpoints with the breakdown data for six panels:
  - `byPerson`: initiator of runs — join span metadata runId → agent_run.requested_by_user_id
    (queued runs); chat runs carry userId in metadata directly. i18n: "Who started runs in
    a chat or with a mention"
  - `byTrigger`: grouped by trigger enum (chat/mention/schedule/issueEvent/workflow per the
    onboarding slide)
  - `bySchedule`: grouped by agent_schedule — "What each schedule spent"
  - `byWorkflow`: grouped by workflow — "What each workflow used" (needs workflows feature
    data; defer this panel if workflows not yet built — render the other five)
  - `tools`: tool-call spans grouped by tool, with failure counts — "Tool calls and how many
    failed"; data is in `tool_call` span types
  - `latency`: median + p95 per day — compute from root span durations
- Panel i18n keys exist under `agentAnalytics.json` `preview.*` — exact titles/descriptions.
- Panel chrome: `Panel.tsx` props {title, description, value?, valueLabel?, className?, children}
  — `rounded-xl bg-card p-5 shadow-sm`; grid `xl:grid-cols-2`; replicate UsageBreakdown
  (MeasureTabs tokens/cost + BarList) patterns.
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

- R1: a child run's cost is not double-counted across panels — each panel groups ALL runs
  by its own dimension, but within one panel each run appears exactly once.
- R2: schedule breakdown includes only schedule-triggered runs; a manual run of the same
  agent stays in its own trigger bucket.
- R3: team scope applies the same team-scope filtering as CE panels to every new panel.

## Open questions

1. VERIFIED: agent_run has parentRunId/rootRunId, scheduleId, trigger, requestedByUserId.
   Span root metadata carries runId+trigger for queued runs, userId for chat runs,
   scheduleId when scheduled. Person attribution = join metadata.runId → agent_run.
2. Trace retention (default 30d) silently truncates long windows — panels must show data
   only within retention or read from the durable spend table if budgets built it first
   (see agent-budgets.md — that table carries trigger/scheduleId/userId per design).
   Decide at build: if budgets shipped, prefer the spend table for byPerson/byTrigger/
   bySchedule durability.

## Verification

Tests: breakdown sums equal the totals panel (conservation check — no run lost or double
counted), both scopes, empty data. Browser: panels render at workspace and team scope.

## Permissions

| Action | Who | Enforcement |
| --- | --- | --- |
| Team-scope analytics (incl. new panels) | `agent_usage` `read` in the team, narrowed per-project for members | existing CE guard `teamPermission: ['agent_usage', 'read']` + `projectsWithPermission` — unchanged |
| Workspace-scope analytics | owner + admins | `workspaceManager` macro — unchanged |

- Trace privacy rule stands: only the person who chatted reads a chat trace — the
  breakdowns aggregate cost/tokens WITHOUT exposing trace content. byPerson must show
  spend per person, not prompt content — no new privacy surface.

## Effort and notes

Small-medium — 2-4 days. Natural pair with agent budgets (same data machinery); ship
together in phase 2.
