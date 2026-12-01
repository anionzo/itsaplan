# Schedules on issue events

## Goal

Agent schedules start not only on cron and state-entered (CE), but on four issue events
— created, assigned, label added, commented — optionally narrowed by an issue filter and
capped in frequency, without agent feedback loops. Verified against code 2026-12-01.

## Constraints and non-goals

- Use exactly these type strings: **`issue.created`, `issue.assigned`,
  `issue.label_added`, `comment.created`** — CE's upsell UI already names them
  (`SettingsScheduleTypeField.tsx:35-48`) and i18n labels exist. Do not invent others.
- Never modify the core schedule machinery — extend through the four setters only.
- Do not emit events from new call sites — hook `onProjectEvent`; if an event is missing
  there, that is a gap to document, not to patch in core services.
- The options check runs for **every** schedule write of every type — return options
  unchanged for types you don't own. Never break core cron/status writes.
- Non-goal: `request.*` trigger types (different feature, portal); run-on-demand for
  event types (core already refuses it, correct).

## What CE already has (verified)

- `agent_schedule.options` jsonb — reserved for extensions verbatim
  (`schema/app.ts:719-721`); check constraint allows non-core types with cron/nextRunAt/
  columnId all null (L728-733). `agent_run` trigger `'event'` already allowed
  (L845).
- Extension API (`apps/api/src/modules/agents/schedules/extension.ts`):
  ```ts
  setScheduleTypes(types: string[]): void
  setScheduleOptionsCheck(fn: (input: {
    type, options, projectId, copy?: CopyIdMaps
  }) => Promise<ScheduleOptions>): void   // throw HttpError to refuse
  setScheduleIssueFilter(fn: (schedule, issueIds: number[]) => Promise<number[]>): void
  ```
- `queueScheduleRuns(scheduleIds, issueIds, actorUserId, lead)` — `issue-runs.ts:91`.
  Skips core types, inactive/unsupported schedules, and schedules whose **own agent**
  is the actor (`notActor`, L31-33); inserts `agent_run` rows with trigger `'event'`,
  prompt = lead + schedule.prompt, honors delaySec, stamps lastRunAt.
- Write-path wiring done: POST/PATCH schedule routes already validate types and run the
  options check, including copy path with `CopyIdMaps`. PATCH refuses unsupported
  schedules with the exact downgrade 409.
- `onProjectEvent(listener)` — `webhooks/emit.ts:69-75`:
  `listener({ projectId, type, actor, load })`; errors caught/logged, payload lazy via
  `load()`. `actorId(actor)` extracts user id or null.
- `remapViewFilters(filters, maps)` — exported from `modules/projects/copy.ts:181`,
  purpose-built for copying stored filter sets.
- `applyFilters(issues, rawFilters, columns)` — `modules/views/filters.ts:185` —
  server-side filter evaluation for `setScheduleIssueFilter`.
- Web: dialog props contract `{ projectKey, agents, columns, initial?, saving, onSave,
  onClose }`; display side needs zero work (`useScheduleTypeName` falls back to keys,
  rows already render "When its trigger fires"); icons already chosen in the locked map
  (CirclePlus, UserRound, Tag, MessageSquare); `issueTaskPlaceholder`/`issueTaskHint`
  i18n keys already exist for exactly this dialog.

### Event coverage — verified emission map

| Type | Webhook event | Emitted | Gap |
|---|---|---|---|
| issue.created | `issue.created` | `issues/service.ts:1205` | — |
| issue.assigned | `issue.assigned` | `issues/service.ts:1391` on update only | creation-with-assignee does NOT emit it |
| issue.label_added | `issue.label_changed` | `issues/service.ts:1499` | fires for removals too — must inspect `labelChange.added` non-empty |
| comment.created | `comment.created` | `issues/activity.ts:375` | includes agent-authored comments — loop protection critical |

## What to build — tasks

### T1 — the extension module

- Files: create `apps/api/src/pro/schedule-issue-events.ts`; register its install in
  `apps/api/src/pro/index.ts`; test `apps/api/src/pro/__tests__/schedule-events.test.ts`.
- Install sequence:
  1. `setScheduleTypes(['issue.created', 'issue.assigned', 'issue.label_added', 'comment.created'])`
  2. `setScheduleOptionsCheck` — validate `{ filters?: FilterSet, maxRunsPerHour?: number(1..100) }`,
     strip unknown keys, 400 on bad shapes; copy path remaps with `remapViewFilters`.
  3. `setScheduleIssueFilter` — for the four types only: load `options.filters`; empty →
     all pass; else `getIssues` + `applyFilters` with the project's columns.
  4. `onProjectEvent` listener mapping events per the table above; for label_changed
     require `labelChange.added` non-empty; then `queueScheduleRuns`.
- Run caps: before queueing, one query
  `SELECT schedule_id, count(*) FROM agent_run WHERE schedule_id = ANY($1) AND created_at > now() - interval '1 hour' GROUP BY 1`
  and drop schedules at `maxRunsPerHour`.
- Loop protection: skip entirely when `actor` is **any** agent bot — one query
  `SELECT 1 FROM ai_agent WHERE user_id = $1` (same lookup as `resolveActor` in
  emit.ts:44-50). Applies to all four types.
- Done when: tests below pass.

### T2 — the dialog

- Files: create `apps/web/src/pro/ScheduleDialog.tsx`; export it as `ScheduleDialog`
  override in `apps/web/src/pro/index.ts`; i18n keys in every locale.
- Extend the core dialog (copy it as the base): for the four types show the filter
  editor + delay + cap input; include `options` in the saved `AgentScheduleInput`
  (`options` already in the input type, `agentSchedules.ts:51`).
- Filter editor: copy the actions feature's filter UI (`FilterSet` model in
  `apps/web/src/utils/filters.ts`).
- Type picker: the four types as real SelectItems with the locked map's icons; remove
  the upsell branch.
- Done when: create/edit/round-trip each type in the browser; unsupported/downgrade
  rows still render as today.

## Behavior rules

- R1: a change made by an agent starts no run — any agent, not just the schedule's own.
- R2: `issue.assigned` does not fire on creation-with-assignee (upstream emits nothing
  there) — the created-trigger filter is the answer; document, don't patch.
- R3: label removal never fires `issue.label_added`.
- R4: filters evaluate at event time against current values.
- R5: paused or unsupported schedules never fire (core handles — do not reimplement).

## Open questions

1. Do import paths emit these events? → Assume not (imports don't emit); acceptable —
   bulk imports shouldn't trigger agents anyway. Document; no action.
2. Cap window fixed at 1h vs configurable → v1: fixed 1h window with configurable count;
   if users ask, add window to options later — shape already allows extension.

## Verification

```bash
cd apps/api && bun test --env-file=../../.env.test src/pro/__tests__/schedule-events.test.ts
```

Tests (behavior-named):
- creating each type round-trips options through the check; cron/column refused 400
- issue created → run queued only for matching project's `issue.created` schedules
- assign on update fires `issue.assigned`; create-with-assignee does not
- label add fires; label-remove-only does not
- comment by any agent bot queues nothing; comment by a person queues
- filter matches/non-matches; empty filter passes all
- at cap no new run; after window slides runs resume
- copy: project copy remaps label/column/field ids inside options.filters
  (mirror `schedule-extension.test.ts:203-232`)
- delaySec honored; core cron/status writes unaffected by the options check

## Permissions

| Action | Who | Enforcement |
| --- | --- | --- |
| Read/create/edit/delete schedules of a project | `agent_schedules` permission in that project (default role has `read`) | CE `permission: ['agent_schedules', ...]` guard on `:projectKey` routes |
| Trigger a schedule manually | same permission, `create` action | existing CE manual-run route |
| Extension types (issue-event types) | same as the schedule itself — no new permission | decision: no new permission resource, the feature extends an existing one |

- The agent a schedule runs acts with **its own** project role, not the schedule
  creator's — unchanged from CE cron schedules.
- Loop protection is a safety invariant, not a permission: a change made BY an agent
  starts no run (mirrors the mention rule: an agent's comment never starts an agent).

## Effort and notes

Medium — backend wiring ~1-2 days with tests; the filter editor UI is the other half.
Build after multi-workspace + SCIM: it validates the seam-extension pattern end-to-end
and produces the exact machinery workflows will reuse.
