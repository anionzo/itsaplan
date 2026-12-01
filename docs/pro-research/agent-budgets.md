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
- Cost data: mastra span rows carry cost, tokens, agent and run identity — CE
  `liveCostForRun` (runtime/analytics.ts) reads it in real time. Per-run rows
  (`agent_run`) have trigger, timing, cost/token columns.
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
  scope_id (null for workspace scope), period (day|month), cap_usd, created/updated.
  Unique (workspace, scope_type, scope_id, period).
- CRUD routes owner-only + a usage endpoint returning per-budget spend in current period.
- Spend accounting design: decide between (a) per-period counter rows incremented when a
  run finishes (cheap admission check, needs careful timezone semantics) and (b) query
  mastra spans on demand (no drift, slower). Verify span query cost first — open question 1.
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
- R2: periods are calendar periods in the workspace owner's timezone — hmm, simpler: UTC
  calendar day/month. Pick UTC at build unless the preview specifies otherwise.
- R3: scope attribution — a run counts toward every scope it belongs to (its project, its
  project team, the workspace, and the person it ran for).
- R4: budget of zero = hard stop. Budget removal = immediately unblocked.

## Open questions

1. Spend accounting counters vs query-on-demand → measure span query cost at T1; if the
   spans table is indexed on run/agent, query-on-demand is simpler and exact — prefer it.
2. Does InternalWork carry enough identity (workspaceId, teamId, projectId, for-user) at
   refusal time? → read the type at T2 start; if missing, extend the InternalWork
   construction sites — they are few.
3. How are schedule-triggered runs attributed to a person? → if unattributable, they count
   toward team/project/workspace scopes only — document this, do not fabricate a person.

## Verification

Tests: counter accuracy across mixed triggers, refusal precedence (person cap hit before
workspace cap — report the most specific scope), period rollover, UTC edge, CE stock
refusals still work after replacement install. Browser: cap reached mid-testing session.

## Effort and notes

Medium — 1-2 weeks; depends on agents.md doc mastery. Ship in phase 2 — pairs with
agent-analytics extras (same data machinery).
