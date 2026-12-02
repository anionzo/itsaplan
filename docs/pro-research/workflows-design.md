# Agent workflows — M1 design

Resolves the open questions of `docs/pro-research/workflows.md` and designs M1.
Verified against code 2026-12-01. Citations are file:line in the fork.

## Decisions

**D1 — Advancement is a background poll, not a listener.** `emitRunsFinished` has no
listener seam: it groups the finished runs and calls `emitWebhookEvents` directly
(`apps/api/src/modules/agents/core/run-finished.ts:36-43`). `markRunSuccess` and
`markRunFailed` write the run in one UPDATE and then await `emitRunsFinished` outside
any transaction (`run-queue.ts:469-489`, `run-queue.ts:503-518`), so a listener there
could enqueue synchronously — but a process crash between the write and the listener
would lose the advancement forever. A poll on finished unprocessed step runs recovers
from any crash on its next tick, needs zero upstream diff, and is safe with several
api replicas the way `background.ts` jobs already are (`src/background.ts:9-13`). Cost:
up to one poll interval of latency between steps, nothing next to a minute-long agent
run. The engine is a new loop in `startBackgroundJobs` (`src/background.ts:18`) plus an
exported `advanceWorkflowRuns()` the tests call directly, since tests import `app` and
never start background jobs (`apps/api/AGENTS.md`).

**D2 — Step runs reuse trigger `'event'`; no core schema patch.** The DB constraint
`agent_run_trigger_check` admits only the eight core values
(`packages/db/drizzle/0185_agent_run_api_trigger.sql:2`), so adding `'workflow'` means
both a constraint replacement and a patch to the `agentRunTrigger` union
(`apps/api/src/modules/agents/model.ts:20-29`). That union is not type-level only: it
validates route responses (`modules/agents/core/model.ts:216` and `:387`), so storing
`'workflow'` without patching it breaks the run history routes. Reusing `'event'`
avoids both diffs. Framing fits: an `'event'` run with an issue is framed by
`frameIssueTask`, which passes `run.prompt` through first
(`core/prompt/framing.ts:104-119`), and one with no issue becomes
`Carry out the following task:\n\n<prompt>` (`framing.ts:78-80`). Analytics cost:
`byTrigger` groups by the raw trigger string (`core/runtime/analytics.ts:452-453`), so
workflow spend lands in the `event` bucket mixed with issue-event schedule runs —
accepted for M1; a per-workflow breakdown can only come from our own tables anyway
(the analytics UI already expects it, `apps/web/messages/en/agentAnalytics.json:75`)
and is out of M1 scope. The round-robin alternative `'manual'` was considered and
rejected: it would muddy manual schedule runs instead, the same cost for a worse fit,
since `'event'` already means "automation started this".

**D3 — Verdict contract: a trailing fenced block, parse failure fails the run.**
`markRunSuccess` stores the run's final answer text in `agent_run.output`
(`run-queue.ts:469-489`); the text is truncated to `maxAnswerChars` keeping the start
(`docs/dev/agents.md` size limits), so a verdict block at the very end survives any
real run. The step agent must end its answer with:

<pre>
```verdict
verdict: pass | send_back | fail
notes: free text, may span lines
```
</pre>

Parse rule: the output, trailing whitespace stripped, must end with a fenced block
whose info string is `verdict`; the last such block is the verdict. `verdict:` is
required, one of the three values; `notes:` is optional and everything after it is the
notes, verbatim. Anything else — no block, unknown value, block not at the end — is a
parse failure: the step is `failed` and the workflow run fails with the reason
"Step `<name>` ended without a valid verdict block". `send_back` on a step with no
`send_back_step_id` fails the run the same way. Notes flow verbatim into the next
round's input (R2), never summarized. The engine appends the contract instructions to
every step prompt (template in "Prompt composition" below), so the agent cannot claim
ignorance. Structured tool output was considered and rejected for v1: text parsing is
model-agnostic and debuggable from the run's answer view.

**D4 — Permission: reuse `agent_schedules`, no extension.** `agent_schedules` is a
core resource with full CRUD (`packages/db/src/permissions.ts:19`), the default role
already has its `read` (`docs/dev/agents.md`), and upstream's own nav slot for the
workflows section gates on it (`workflows.md` line 29-30: the CE preview section uses
`resource: 'agent_schedules'`). Workflows are project automation like schedules;
splitting `agent_workflows` out through `setPermissionExtensions`
(`shared/permissions.ts`, tested in `modules/roles/__tests__/integration/permission-extensions.test.ts`)
adds a parallel resource nobody can name a use for yet — YAGNI. The spec's `ai_agents`
idea was considered and rejected: editing a workflow is closer to editing a schedule
than to editing an agent, and the nav slot says what upstream intended.

**D5 — Workflow definitions are project-scoped.** The spec's table sketch carries
`project_id` while its permission section says team-scoped. Project-scoped wins: every
route stays under `:projectKey` with the plain `guards` permission macro, steps can
only reference agents of that project (checked at save and at enqueue, R3), and runs
never cross projects. Cross-project workflows are a listed non-goal.

**D6 — Step rows are inserted directly, like schedule issue-runs.** `enqueueAgentRun`
types its trigger as `'mention' | 'delegation' | 'field' | 'api'` (`run-queue.ts:173`)
and is built for mentions and delegations. The schedules extension inserts `agent_run`
rows directly with full control over trigger, prompt and timing
(`modules/agents/schedules/issue-runs.ts:136-152`). The engine does the same.

## Data model

Tables are declared as drizzle `pgTable` in the pro module, the forms precedent
(`apps/api/src/pro/forms/index.ts:21-32`), never in `packages/db`. SQL is hand-written
in `apps/api/pro-migrations/0006_workflow.sql` (next free number; highest existing is
`0005_portal`, journal `apps/api/pro-migrations/meta/_journal.json`) plus one journal
entry. The migrator applies the folder after the core's under the same lock when
`BUILD_MIGRATIONS_DIR` is set (`packages/db/src/migrate.ts:27-31`).

```
workflow:        id serial pk, project_id int not null -> project cascade,
                 name text not null, enabled bool not null default true,
                 layout jsonb not null default '{}',
                 position double precision not null,
                 created_by text, created_at timestamptz default now(),
                 updated_at timestamptz default now()
                 index on (project_id)
workflow_step:   id serial pk, workflow_id int not null -> workflow cascade,
                 agent_id int not null -> ai_agent cascade,
                 name text not null, prompt text not null default '',
                 position double precision not null,
                 next_step_id int null -> workflow_step set null,
                 send_back_step_id int null -> workflow_step set null
                 index on (workflow_id)
workflow_run:    id serial pk, workflow_id int not null -> workflow cascade,
                 seq int not null,           -- per-workflow counter, row lock on workflow
                 status text not null default 'running',   -- running|done|failed|canceled
                 trigger text not null default 'manual',   -- manual|cron|event|webhook
                 issue_id int null -> issue set null,
                 started_by text null,
                 fail_reason text,
                 created_at timestamptz default now(), finished_at timestamptz
                 unique (workflow_id, seq), index on (workflow_id, status)
workflow_run_step: id serial pk, run_id int not null -> workflow_run cascade,
                 step_id int not null -> workflow_step cascade,
                 agent_run_id int null -> agent_run set null,
                 round int not null default 1,
                 state text not null default 'running',    -- running|done|failed|back
                 input text not null default '', output text, sendback_notes text,
                 input_tokens bigint, output_tokens bigint,
                 started_at timestamptz default now(), took_ms int
                 index on (run_id), index on (agent_run_id)
```

Cost is not stored: it is summed at read time from `agent_spend` by `run_id`
(`pro-migrations/0001_agent_budget.sql`), so it is exact even when a step is retried.
`agent_run_id` uses `set null`: a run deleted with its agent or issue keeps the step
row readable.

### Revision triggers

The run dock live-refreshes through `useLiveRefresh`. One new scope kind is added with
`setScopeKinds` (`modules/sync/service.ts:38`): `agentWorkflows` → key
`workflows:<projectId>`, resource `agent_schedules`, with the web mirror in
`apps/web/src/utils/revScopes.ts`. The migration carries one function modelled on
`rev_checklist_item` (`packages/db/drizzle/0070_revision_triggers.sql:78`) that
resolves the project through `workflow` (for `workflow` itself and `workflow_step`)
or through `workflow_run -> workflow` (for both run tables), plus four trigger lines:

```sql
CREATE TRIGGER workflow_rev AFTER INSERT OR UPDATE OR DELETE ON workflow
  FOR EACH ROW EXECUTE FUNCTION rev_workflow();
CREATE TRIGGER workflow_step_rev ... ON workflow_step ... rev_workflow();
CREATE TRIGGER workflow_run_rev ... ON workflow_run ... rev_workflow();
CREATE TRIGGER workflow_run_step_rev ... ON workflow_run_step ... rev_workflow();
```

`bump_rev('workflows:<projectId>', project_id)` inside; the function touches no core
scope, so it stays outside the core lock order (`packages/db/AGENTS.md` line 60-62).

## Engine state machine

Lives in `apps/api/src/pro/workflows/engine.ts`; invoked by a `startLoop` in
`background.ts` (2–5 s interval) and directly by tests. Each tick:

```
rows = select wrs join agent_run ar on ar.id = wrs.agent_run_id
       where wrs.state = 'running' and ar.status <> 'pending'
for each row, in its own transaction:
  1. claim: update workflow_run_step set state = <terminal state of the branch below>
     where id = wrs.id and state = 'running'; zero rows affected means another
     replica advanced it — skip. The branch is decided first, written once.
  2. read ar.status, ar.output, ar.input_tokens, ar.output_tokens, ar.finished_at
  3. branch:
     ar canceled            -> wrs 'failed', workflow_run 'canceled', finished_at now
     ar failed              -> wrs 'failed' (output kept), run 'failed',
                               reason = ar.last_error
     ar success, no verdict -> wrs 'failed', run 'failed',
                               reason 'Step <name> ended without a valid verdict block'
     verdict fail           -> wrs 'failed', run 'failed', reason = notes or 'fail verdict'
     verdict pass           -> wrs 'done' (output, tokens, took_ms);
                               if step.next_step_id: start it round 1
                               else run 'done', finished_at now
     verdict send_back      -> wrs 'back', sendback_notes = notes;
                               target = step.send_back_step_id (null -> parse-style failure)
                               rounds = count wrs of target in this run
                               if rounds >= 10: run 'failed', reason round cap (R4)
                               else start target at round rounds+1
  4. "start step S at round R" inside the same transaction:
     - agent missing or disabled -> run 'failed', reason names the step (R3),
       no agent_run inserted
     - else insert agent_run (trigger 'event', issue_id of the workflow run,
       started_by_user_id = run.started_by, no initiator — as schedule runs,
       issue-runs.ts:142-152), insert wrs row state 'running' round R
       with input = composed prompt, agent_run_id linked
```

R1 needs nothing: runs are independent rows and the engine never mutates another
run's rows. The cap is hard-coded 10 (spec open question 3).

## Prompt composition

`input` of every step run, stored verbatim on the wrs row:

```
<step.prompt>

## Workflow
You are step "<step.name>" (round <n>) of the workflow "<workflow.name>".
[round > 1:] This work was sent back for another round. The reviewer wrote:

<sendback_notes verbatim>

[has predecessor output:] The previous step returned:

<previous step output, verbatim minus its verdict block>

[run.issueId:] The work item this run is about is <identifier> "<title>" (issueId <id>).

## Required ending
End your answer with a verdict block in exactly this shape, as the last thing you write:

```verdict
verdict: pass | send_back | fail
notes: <what the next step or the reviewer needs to know>
```

pass — the step is complete. send_back — the work needs another round at
"<sendBackStep.name>"; the notes say what to fix. fail — the run stops; the notes say why.
```

## M1 route surface

Module `apps/api/src/pro/workflows/` (index/model/service/engine), mounted with
`.use(proWorkflowRoutes)` in `planner.ts` next to `proFormRoutes` (`planner.ts:154`),
tag `Workflows` registered in `app.ts`. All under `/projects/:projectKey`, `.use(guards)`:

| Method + path | Guard | Body -> response |
| --- | --- | --- |
| GET `/workflows` | `agent_schedules` read | — -> array of workflow + steps (whole list, no paging: a canvas needs it entire) |
| POST `/workflows` | `agent_schedules` create | `{ name, steps: [{ agentId, name, prompt, nextStepId?, sendBackStepId? }], layout? }` -> 201 dto |
| GET `/workflows/:workflowId` | read | -> dto with steps |
| PATCH `/workflows/:workflowId` | edit | partial; `steps` replaces the chain wholesale in one transaction |
| DELETE `/workflows/:workflowId` | delete | -> 204; running runs of it finish their current step and then fail (agent/step rows cascade) |
| POST `/workflows/:workflowId/run` | `agent_schedules` create | `{ issueId? }` -> 201 `{ runId }`; 409 while… nothing — runs are independent (R1) |
| GET `/workflows/:workflowId/runs` | read | -> whole list newest first, each with seq/status/trigger/timestamps |
| GET `/workflow-runs/:runId` | read (entityGuard resolving project through workflow) | -> run with steps: state, round, input, output, sendbackNotes, tokens, cost, tookMs |

`seq` is issued under a row lock on `workflow`, the `createIssue` pattern. Validation
`t` schemas in `model.ts`; failures throw `HttpError`; responses spread `commonErrors`.

## M1 task breakdown

1. **Migration + tables** — write `0006_workflow.sql` + journal entry, drizzle table
   objects in `pro/workflows/tables.ts`; verify: `bun run db:migrate:test` applies,
   `select * from workflow` answers, triggers exist (`\df rev_workflow`).
2. **CRUD routes** — list/create/read/update/delete; verify: api tests happy path +
   one invalid per field + non-member 403 + owner succeeds.
3. **Manual run route** — creates `workflow_run` (seq under lock) and starts step one;
   verify: run row and first wrs row exist, `agent_run` queued with trigger `event`.
4. **Engine** — `advanceWorkflowRuns()` with the claim-and-branch transaction;
   verify: unit-style integration test advancing fabricated rows.
5. **End-to-end test** — the fake-model suite below: 2-step chain completes, tokens
   copied, cost read from `agent_spend` absent is null.
6. **Verdict paths** — parse failure, fail verdict, send_back round 2 with verbatim
   notes, round cap at 10, send_back without back edge.
7. **R3 test** — delete the agent of step two mid-run; run fails with the step named.
8. **Cancel propagation** — cancel the live `agent_run` through the existing route;
   the run ends `canceled`.
9. **Scope kind + revision** — `setScopeKinds` install in the module's installer,
   web mirror entry; verify: a write moves `workflows:<projectId>` (`GET /sync/rev`).
10. **Background loop** — one `startLoop` line in `background.ts` (upstream diff of
    two lines, additive); verify manually in dev.

## M2 — triggers

Cron: a workflow carries `cron`/`next_run_at` columns of its own — reuse neither
`agent_schedule` (it is one agent's) nor `setScheduleTypes` (its types queue agent
runs, not workflow runs). The advancement loop's cousin polls due enabled workflows
and starts runs; the job-settings machinery needs nothing new. Issue events: register
a listener through `onProjectEvent` exactly as `installScheduleIssueEvents` does
(`pro/schedule-issue-events.ts:146-202`), with the same agent-actor loop guard
(`actorId` + `isAgentUser`, line 150-152). A workflow trigger config row stores which
events arm it.

## M3 — canvas editor

React Flow (`@xyflow/react` already a dependency) copying `NoteCanvas.tsx` and
`useCanvasAutosave`; node types trigger/step, linear edges plus send-back pill; layout
persisted to `workflow.layout`. Run dock reads the M1 routes and live-refreshes on
`workflows:<projectId>`.

## M4 — webhooks, cancel/resume, MCP

`POST /webhooks/workflow/:id/:secret` outside `planner` (session-less, the portal
precedent `proPortalPublicRoutes` mounted in `app.ts:425`), HMAC per
`modules/webhooks/service.ts:39`, rate-limited per IP as form submissions are. Cancel:
cancel the live `agent_run` rows through the existing machinery and record who;
resume re-queues from the first non-done step. `mcpTool()` on run/create routes,
`setWebhookEvents` for `agent_workflow_run.finished` sent with
`emitExtensionWebhookEvent` (`modules/webhooks/emit.ts:100`).

## Test plan

Fake-model pattern of `run-step-limit.test.ts:12-68`: `Bun.serve` on port 0 answering
OpenAI-compatible chat completions, a credential of `openai-compatible` pointing at
it, `createAgent` with that credential. The endpoint's answer text carries the verdict
block under test — `pass`, `send_back` with notes, malformed, or missing. Drive the
queue by calling `processAgentRuns()` directly (`run-step-limit.test.ts:7-8`), then
`advanceWorkflowRuns()`, alternating until the run ends. Read `agent_run.output` only
through rows — the API serves it — and assert workflow state through the M1 routes.
Every test ends with `await getMastra().observability.flush()` in `afterEach`
(`run-step-limit.test.ts:66-68`): late spans count as the next test's runs.
Coverage matrix: linear completion, send-back round 2 verbatim notes, parse failure,
fail verdict, round cap 10, agent deleted mid-run, external cancel, cost aggregation
from `agent_spend`, two concurrent runs independent (R1).
