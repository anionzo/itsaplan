# Agent budgets per workspace

## Goal

A workspace owner caps agent spending per person, per team, per project or for the whole
workspace, per day or per month. Runs stop when the budget is out. Verified 2026-12-01.

## Constraints and non-goals

- Enforcement goes ONLY through `setAgentRunRefusal`/`setAgentRunAdmission` — never patch
  the queue or runner internals.
- Never interrupt a run already in progress (spec: "A run in progress finishes" — hmm, the
  spec text says otherwise: check exact wording at build; default is new runs refused, in-flight
  runs finish).
- Non-goal v1: alerts/notifications when a budget is hit — the row just shows the cap is
  reached. Non-goal: billing integration, cost markup.
- Never use chat token/cost data for budget decisions — budgets count only agent runs
  (mastra spans), not chat usage.

## What CE already has (verified)

- `setAgentRunRefusal` — `apps/api/src/modules/agents/core/run-refusal.ts:21`; consulted
  by the poller, chat prepare and API task queue. CE behavior (suspended/readonly/archived)
  is installed unconditionally and already covers concurrent-run limiting. Pro installs must
  REPLACE the CE installer chain wholesale — reimplement those same refusal reasons in the
  fork chain or suspended agents will run.
- COST IS NEVER PERSISTED — CE computes it at read time from mastra_ai_spans via
  estimateCost (model-pricing.ts), and spans are DELETED after traceRetentionDays
  (default 30). A monthly budget over spans silently un-spends on day 31. A durable
  spend table is mandatory — this is the core design decision, see T1.
- `agent_run.inputTokens/outputTokens` is only the LAST model call's context size —
  never summable. `agent_chat_usage` is one overwritten row per thread — useless for
  budgets. Chat has no agent_run row at all; chat spend exists only in spans.
- VERIFIED refusal contract (run-refusal.ts, 29 lines): InternalWork = {agentId, teamId,
  projectId, userId|null} — userId is the person the work is FOR, null for the project's
  own work (schedules). No workspaceId (one lookup via teamWorkspaceId), no trigger —
  but sufficient for all four documented budget scopes. CE default is `refuseNothing` —
  "a self-hosted instance refuses nothing" — so the fork chain does NOT need to
  reimplement CE stock refusals. Call sites: poller (run-poller.ts:53-62 — refused run
  is markRunFailed PERMANENTLY, reason string becomes lastError), chat prepare
  (runtime/index.ts:320-328 — HTTP 403 code run_refused), API queue (service.ts:459-465
  — refused before enqueue, no row). Only chat+API are checked synchronously; mention/
  delegation/schedule runs are checked only when the poller claims them.
- Exact preview layout: 4 summary figures (spent, limit, left, FORECAST — "Forecast for
  the period"), spend-over-time chart with destructive dashed LIMIT line and dashed
  forecast continuation, budget list rows with progress tracks running 0%→160% of limit
  (100% marker at left 62.5%), rows expandable with ChevronRight. i18n contract from
  onboarding: "per day, week or month" — WEEK is also a period, and "Once a budget is
  spent, agents start no new runs." Section icon is WalletCards, group 'overview',
  inserted right after the 'queue' section.
- UI spec figures: table with scope icon + name + spent this month + period + cap + edit;
  table caption "Stopped work in progress keeps its work item". Wait — verify exact preview
  at build: `WorkspaceAgentBudgetsPreview.tsx`, list at `WorkspacePreviewBudgetList.tsx`,
  chart at `WorkspacePreviewSpendChart.tsx`.
- Empty-state figures: calendar-days icon, "No budgets yet", agentBankPlus add button.
- Slot: owner-only workspace section `{ id: 'agent-budgets', icon: BanknoteArrowDown, group:
  'agents' }` — inserts after the run queue section.

## What to build — tasks

### T1 — schema + api

- Table `agent_budget`: id, workspace_id, scope_type (workspace|team|project|person),
  scope_id (null for workspace scope; null for person scope too — person budgets apply
  per-person), period (day|week|month), cap_usd, created/updated.
- Table `agent_spend` — THE design decision: durable per-run/per-chat-answer rows written
  at completion: workspaceId, teamId, projectId, userId null, agentId, trigger,
  scheduleId null, runId null (null = chat), inputTokens, outputTokens, costUsd.
  Written by a small reader at markRunSuccess/markRunFailed time (poller) and at chat
  completion — aggregates the just-finished trace's model_inference spans through the
  existing estimateCost while spans are still fresh. Cost is locked as-paid at write
  time — deliberately diverges from the dashboard's re-price-on-read semantics:
  "budget spent" must never retroactively change. This same table feeds the analytics
  extras panels (byPerson/byTrigger/bySchedule) — build it once for both features.
- Refusal check reads current-period sums per scope with indexed lookups — no span
  queries at admission time.
- CRUD routes owner-only + usage endpoint.
- Done when: api tests pass.

### T2 — refusal chain

- In pro/index.ts install chain: [CE stock rules reimplemented, budgets]. Budget rule:
  attribute the run's scope (person who triggered / team / project / workspace — need
  InternalWork fields; open question 2), sum current-period spend, refuse if ≥ cap.
  Refusal message must be user-meaningful: "Monthly budget for team X reached".
- Done when: tests — refused run produces the message; under-cap runs proceed.

### T3 — UI

- Replace preview: budgets table (per preview figures), create/edit dialog (scope picker,
  period, cap), spend chart per preview layout.
- Done when: browser walkthrough — cap a budget, trigger runs until refusal.

## Behavior rules

- R1: multiple budgets can cover one run (person budget + team budget + workspace budget) —
  ALL must have headroom; the first exhausted one is the refusal reason.
- R2: periods are UTC calendar day/week/month (week starts Monday). Simple and documented.
- R3: scope attribution — a run counts toward every scope it belongs to (its project, its
  project team, the workspace, and the person it ran for).
- R4: budget of zero = hard stop. Budget removal = immediately unblocked.

## Open questions

1. VERIFIED: InternalWork carries agentId/teamId/projectId/userId — sufficient, no
   extension needed. Schedule/cron work has userId null → counts toward
   project/team/workspace scopes only — do not fabricate a person.
2. Chat completion hook placement → find where recordContextUsage is called in the chat
   streaming path and write spend rows alongside; verify at build.
3. External agents write no spans → budgets cover internal agents only. Document this
   limitation in the UI copy; do not build a parallel pipeline.
4. Forecast computation → simple linear extrapolation of current-period spend rate is
   enough for v1; the preview shows it as a dashed continuation line.

## Verification

Tests: counter accuracy across mixed triggers, refusal precedence (person cap hit before
workspace cap — report the most specific scope), period rollover, UTC edge, CE stock
refusals still work after replacement install. Browser: cap reached mid-testing session.

## Permissions

| Action | Who | Enforcement |
| --- | --- | --- |
| Create/edit/delete budgets | Workspace **owner** only (budgets decide money) | `workspaceOwner` guard — hmm, verify: preview sits in workspace settings which owner+admins see; money decisions mirror teamCreation/maxConcurrentRuns owner-only semantics — DECISION: owner only |
| Read budgets + spend | owner + admins | `workspaceManager` macro |
| Being limited | Everyone including the owner — no bypass | refusal hook sees only scope ids |

- Agents have no budget powers; a bot user never manages budgets.
- The god role does not bypass a budget refusal for work in the workspace.

## Effort and notes

Medium — 1-2 weeks; depends on agents.md doc mastery. Ship in phase 2 — pairs with
agent-analytics extras (same data machinery).
