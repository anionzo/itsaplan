# Agent budgets

Pro spec: spending caps per workspace, team, project and person; period day/week/month.
"Once a budget is spent, agents start no new runs." Person budgets include runs agents
start *for* that person; API/MCP runs count toward the sender. UI per budget:
Spent/Limit/Left/forecast, spend-over-time chart, hierarchical expandable budget list.

UI spec sources: `apps/web/src/features/teams/components/workspace/preview/WorkspaceAgentBudgetsPreview.tsx`,
`WorkspacePreviewBudgetList.tsx`, `WorkspacePreviewSpendChart.tsx`, onboarding art
(`budgets` slide — scopes "Whole workspace / Team / Each person", "Run refused — budget
spent" state).

## What CE has

- Enforcement seams, both in `apps/api/src/modules/agents/core/`:
  - `setRunRefusal` (`run-refusal.ts:24`) — `(work) => Promise<string|null>`; asked
    before any internal-agent work (queued run, chat, API task); a reason string refuses.
  - `setRunAdmission` (`run-admission.ts:24`) — `(run) => Promise<number>` seconds to
    defer a claimed run; asked in the poller and the runner claim.
- Usage data already stored: `agent_chat_usage` table, Mastra `mastra_ai_spans` spans
  with tokens+cost (read pattern: `modules/agents/runtime/analytics.ts`). v1.12+/v1.13+
  upstream semantics: a person's usage includes runs agents start for them; API/MCP
  starts count toward the sender — traces carry trigger/person metadata already.
- `model_price` per workspace — cost calculation exists.
- `setLimitsProvider` — workspace ceilings (maxConcurrentRuns, maxRunSeconds) —
  orthogonal but neighboring.
- Web slot: workspace section after `queue`, `{ id: 'agent-budgets', icon: WalletCards,
  group: 'overview' }`.

## Implementation plan

1. Schema: `agent_budget` — id, scope kind (workspace/team/project/user) + scope id,
   period (day/week/month), limit (cents or USD decimal), created_by, timestamps.
   Unique on (scope kind, scope id, period).
2. Spend query: sum cost from spans/usage for the scope within the current period
   window. Person scope: runs started by/for the person (use trigger metadata).
   This query must be fast — it runs before every run start; consider a cached rollup
   table or per-period counter rows incremented at run completion.
3. Enforcement: install `setRunRefusal` — resolve all applicable budgets for the work's
   workspace/team/project/person, return reason string when any is spent. Also install
   `setRunAdmission`? — refusal is enough for v1; admission is for throttling.
4. API routes: CRUD under `/workspaces/:id/agent-budgets` (+ team/project scopes nested
   or flat with params); a spend-summary endpoint per scope for the UI figures.
5. UI: workspace section replacing preview — figures strip, spend chart, hierarchical
   budget list with create/edit dialog. Copy preview layout.
6. Surfacing refusals: when a run is refused the user must see why — check how run
   refusal surfaces in chat/API today (it returns the reason string; make sure UI shows it).
7. Permission: reuse `agent_schedules`-style resource or add `setPermissionExtensions`
   entry if finer control needed. v1: workspace owner/admin manage workspace budgets,
   team admins manage team budgets.

## Effort estimate

Medium — enforcement hooks are trivial to install; the correct/fast spend accounting is
the real design work.
