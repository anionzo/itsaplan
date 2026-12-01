# Agent analytics extras

Pro spec: beyond CE's cost-per-agent/project/model — breakdowns **by person, trigger,
schedule and workflow**, plus **run time** (median/p95 per day) and **tool calls**
(counts and failures). Panels:
- By person — "Who started runs in a chat or with a mention."
- By trigger — "What started the runs." (chat, mention, schedule, issue event, workflow)
- By schedule — "What each schedule spent."
- By workflow — "What each workflow used."
- Tools — "Tool calls and how many failed."
- Run time — "Median and 95th percentile per day."

## What CE has

- Full core analytics: `GET /teams/:teamId/agent-analytics` and
  `/workspaces/:id/agent-analytics` — cost/tokens/runs by model, agent, project, day
  (`docs/dev/agents.md`). Span data in `mastra_ai_spans` carries trigger/schedule/person
  metadata already.
- The slot: `AgentAnalyticsExtras` with props `{ scope: AgentAnalyticsScope; days: number }`
  rendered below the core panels in both `WorkspaceAgentAnalyticsSection` and
  `TeamAgentAnalyticsSection`. `AgentAnalyticsScope` = `{ workspaceId }` or
  `{ teamId, projectIds }`.
- UI spec: `apps/web/src/features/agent-analytics/components/AgentAnalyticsPreview.tsx`
  — uses the core feature's own `Panel` component (reusable as-is).

## Implementation plan

1. API: extension endpoints, e.g. `GET /teams/:teamId/agent-analytics/extras?days=` and
   workspace equivalent, returning the six breakdowns. Aggregation over
   `mastra_ai_spans` — copy the read patterns in `modules/agents/runtime/analytics.ts`.
   - by person/trigger/schedule: group-by on span metadata keys — inspect what CE writes
     into spans first (`runtime/` tracing setup) to get exact attribute names.
   - workflow: group by workflow id — only meaningful once workflows exist; return empty
     series before that (the panel hides when empty).
   - run time percentiles: duration from span start/end; p50/p95 per day — Postgres
     `percentile_cont`.
   - tool calls: tool-call spans by tool name with error flag.
2. Web: implement `AgentAnalyticsExtras` replacement rendering the six `Panel`s with the
   same chart components core panels use.
3. No schema change — pure read-side feature. No permission change: same read access as
   the core analytics section it sits in.

## Effort estimate

Medium — mostly SQL aggregation + panels. Do it after or alongside agent-budgets: they
share the spend-by-scope query groundwork.
