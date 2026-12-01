# Agent workflows

## Goal

A project defines multi-agent pipelines on a canvas: triggers (manual, cron, issue
event, webhook) start a chain of agent steps; each step's output feeds the next; a step
can send work back to an earlier step with notes (review/fix rounds); runs are visible
live with cost/tokens per step. Verified against code 2026-12-01 — the largest feature
in the program; split into milestones.

## Constraints and non-goals

- Never build a parallel run queue — steps execute as ordinary `agent_run` rows through
  `enqueueAgentRun`; the whole claim/lease/retry/trace machinery comes free.
- Do not modify `emitRunsFinished` in place — hook completion the way the seam intends;
  if no listener seam exists there, add one small upstream-shaped seam rather than
  patching logic inline (decision rule below).
- Reuse the schedules issue-event machinery wholesale for issue-event triggers — never
  duplicate the listener.
- `@xyflow/react` v12.12.0 **is already a dependency** (notes canvas uses it) — do not
  add another graph library.
- Non-goals for v1: parallel branches, conditional branching beyond send-back,
  cross-project workflows, workflow templates gallery.
- Inbound webhooks are a new attack surface: HMAC-secret verification modeled on
  `generateSecret` in `modules/webhooks/service.ts:39` is mandatory, plus rate limits.

## What CE already has (verified)

- Slot: project section `{ slug: 'workflows', icon: Workflow, resource: 'agent_schedules',
  group: 'ai-team' }` after schedules — mounts at `/:team/:projectKey/agents/workflows`.
- Exact UI spec — all 8 preview files in `features/settings/components/workflows/`:
  - Canvas: dotted grid `bg-sidebar`; "Triggers" left, "Steps" right; trigger nodes
    236×76 cards (icons: `Kanban` issue event, `Webhook` webhook, `Clock` schedule);
    step nodes: agent avatar, name, status icon; fan-in shared steps; **send-back edge**
    pill with `Undo2` looping backwards; running step highlighted `border-ring`.
  - States: done (Check/green), running (LoaderCircle), failed (X/destructive),
    **back** (Undo2/warning — sent back for fixes).
  - Run history dock: bottom panel (`border-t bg-card`, min-h 220px) or right, toggle in
    header; 3 columns: run list ("Running now"/"History") | run detail (trigger chip,
    "Cost so far", "Tokens so far", "Agent runs", steps table tokens/cost/took) |
    step detail (**Round segmented selector**, "What it got" incl. send-back notes,
    "What it returned" structured output, duration, full-log link).
- Execution primitives:
  - `enqueueAgentRun` — `agents/core/run-queue.ts:153-189` — `{ agentId, projectId,
    issueId?, prompt, trigger?, requestedByUserId?, delaySeconds? }` → run id.
    Trigger enum has no `'workflow'` yet (`agents/model.ts:20-29`) — extend; analytics
    UI already expects a `workflow` trigger (onboarding.json:173).
  - `emitRunsFinished`/`emitRunsCanceled` — `agents/core/run-finished.ts` — fires per
    finished run; the natural advancement hook.
  - `markRunSuccess(id, output, usage)` — output is text, no machine-readable contract
    — the step output contract is ours to design.
  - Ad-hoc chaining exists in primitive form: `update_issue` with `delegateUserId` →
    `enqueueDelegateRun` (`issues/service.ts:1497-1511`) — proves the queue handles
    agent→agent handoffs.
  - Cost/tokens per run readable from agent_run columns + traces
    (`runtime/analytics.ts` pricing).
- Permission seam: `setPermissionExtensions` for `agent_workflows`; webhook seam:
  `setWebhookEvents` + `emitExtensionWebhookEvent` for `agent_workflow_run.finished`;
  copy seam: `setCopySections`.
- Notes canvas reference implementation: `features/notes/components/NoteCanvas.tsx` +
  `useCanvasAutosave` + xyflow styles in `globals.css:1318-1323`.

## What to build — milestones, not one task list

### M1 — data model + linear chains, manual trigger only

- Tables (our migrations dir; revision triggers per packages/db/AGENTS.md):
  ```
  workflow:        id, project_id, name, enabled, position, layout jsonb
  workflow_step:   id, workflow_id, agent_id, name, prompt, position (float ordering),
                   next_step_id null, send_back_step_id null  (v1: linear + optional back edge)
  workflow_run:    id, workflow_id, seq (per-workflow counter), status running|done|failed|canceled,
                   issue_id null, started_by, trigger text, created_at, finished_at
  workflow_run_step: id, run_id, step_id, agent_run_id, round int default 1,
                   state running|done|failed|back, input text, output text,
                   sendback_notes text, tokens_in/out, cost, started_at, took_ms
  ```
- CRUD routes under `:projectKey` with the `agent_schedules` resource; run/step read
  routes; `POST /workflows/:id/run { issueId? }` manual trigger.
- Advancement engine in api (not worker): on agent_run completion (hook point — see
  open question 1), match run→workflow_run_step; evaluate outcome (v1 contract below);
  write input/output, tokens, cost; queue next step or finish; send-back → round+1,
  requeue the earlier step with sendback_notes in its input.
- Step output contract v1: the step agent's final output must end with a fenced
  verdict block, e.g. `verdict: pass | send_back | fail` + optional notes — parsed from
  the text output. Simple, model-agnostic, debuggable. Structured-output tool calling
  is a v2 refinement — decide in the workflow design doc before M1.
- Done when: api test — a 2-step chain runs end-to-end with a fake model; send-back
  produces round 2; cost aggregates.

### M2 — triggers: cron + issue events

- Cron: reuse `setScheduleTypes` — a `workflow.cron` schedule type whose options carry
  `{ workflowId }`; the worker already queues due cron rows… no — workflow runs are not
  agent runs of one agent. Better: a worker-visible poll or api-background job that
  starts due workflow runs. Decide in design doc; either way reuse the job-settings
  poll machinery.
- Issue events: workflow trigger type registered through the same `onProjectEvent`
  listener pattern as the schedules feature — factor the shared mapping so both use it.
- Done when: an issue created in the project starts the workflow run with that issue
  as context.

### M3 — canvas editor UI

- React Flow editor with custom trigger/step node types, linear+send-back edge editing,
  layout persisted to `workflow.layout`. Copy notes-canvas autosave pattern.
- Run history dock — the read-only live view. Poll or live-refresh (`useLiveRefresh`,
  check whether a revision scope covers our tables — likely needs a revision hook).
- Done when: draw a chain in the browser, run it, watch steps light up.

### M4 — webhook trigger + cancel/resume + MCP

- Inbound `POST /webhooks/workflow/:id/:secret` — HMAC verification, rate-limited,
  payload becomes the first step's input context.
- Cancel: canceling a run cancels its live agent_run rows (existing cancellation
  machinery) and records who; resume: finished steps keep results — requeue from the
  first non-finished step.
- `mcpTool()` tags on run/create routes → MCP for free; `setWebhookEvents` for
  `agent_workflow_run.finished`.
- Permission extension `agent_workflows` via `setPermissionExtensions`; agents running
  workflows = the same permission on their role.

## Behavior rules

- R1: one run of a workflow at a time per trigger instance — a second trigger while
  running queues normally (runs are independent), but never mutate a running run.
- R2: send-back notes are part of the next round's input verbatim — never summarized.
- R3: a step whose agent is deleted/disabled fails the run with a clear state, not a
  crash.
- R4: rounds are unbounded in schema but a run hard-stops at 10 rounds per step —
  loops otherwise burn money. Surface the stop as `failed` with reason.
- R5: workflow runs count toward agent budgets exactly like other runs (the budgets
  feature meters agent_run rows — free if budgets land first).

## Open questions

1. Advancement hook point: does `emitRunsFinished` offer a listener seam, or must the
   engine poll `agent_run`? → Read `run-finished.ts` at M1 start; if no listener seam,
   the api background-job pattern (`src/background.ts`) with a 2-5s poll on finished
   unprocessed runs is the fallback — do not patch emit logic inline.
2. `'workflow'` trigger enum extension requires touching the DB check constraint in
   core schema → this is a **core schema patch** — unavoidable small upstream diff;
   alternative: reuse trigger `'event'` and keep workflow linkage in our own tables
   only. Prefer the alternative (zero upstream diff) unless analytics grouping breaks.
3. Rounds cap: 10 hard-coded vs per-workflow option → v1 hard-coded 10, note in UI.

## Verification

Per milestone, api integration tests with a fake model (the suites already run internal
agents against test models — follow `docs/dev/agents.md` test guidance and flush spans
per AGENTS.md). Key behaviors: linear completion, send-back rounds, verdict parse
failure → failed run, cancel/resume semantics, budget interaction, cap enforcement.

## Permissions

| Action | Who | Enforcement |
| --- | --- | --- |
| Create/edit/delete workflows of a team | `ai_agents` `edit` — workflows are agent machinery | decision: reuse agent permissions, do not invent a parallel resource — confirm against the spec figures at build |
| Run/monitor a workflow in a project | `ai_agents` `read` in that project | same |
| The agents a workflow runs | Their own project roles — unchanged | CE agent access model |

- A workflow step's agent acts with its own role; the workflow itself confers no powers.
- Workflow definitions are team-scoped like agents/skills; runs are project-scoped.

## Effort and notes

Very large — M1 alone is a week+ of careful state-machine work; M3 is the second big
rock. Build last in the program. Write a dedicated design doc before M1 resolving open
questions 1-2 and the output contract; this spec is the envelope, not the design.
