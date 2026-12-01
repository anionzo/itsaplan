# Schedules on issue events

Pro spec: beyond CE's cron and state-change triggers — four issue events (**issue
created, assigned, labeled, commented**), only for issues a filter picks, with agent-loop
protection and run caps.

## What CE already has

- Full schedule machinery: `agent_schedule` table with `type` (core: `cron`, `status`),
  jsonb `options` column explicitly reserved for extensions ("The core stores and copies
  them and reads none" — `packages/db/src/schema/app.ts:719-721`), and a check constraint
  allowing any non-core type.
- The extension API — `apps/api/src/modules/agents/schedules/extension.ts`:
  - `setScheduleTypes(types)` — register new types. Nothing in core starts them: **the
    extension queues runs itself** with `queueScheduleRuns(scheduleIds, issueIds,
    actorUserId, lead)` (`issue-runs.ts:91`), which skips core types, filters by project,
    applies `filterScheduleIssues`, inserts `agent_run` rows with trigger `'event'`.
  - `setScheduleOptionsCheck(fn)` — validate/transform `options` on write and on copy
    (with `CopyIdMaps` for id remapping).
  - `setScheduleIssueFilter(fn)` — filter which issues start runs.
  - Schedules of uninstalled types stay stored but inert (`isScheduleSupported`).
- State-change trigger `queueStatusRuns` (`schedules/issue-runs.ts:39`) is the working
  example: called next to every `recordStatusChange`.
- Web: `ce/ScheduleDialog.tsx` re-exports the core dialog; Pro replaces it with one that
  edits types/options. Same props.

## Implementation plan

1. Register four types: `issue-created`, `issue-assigned`, `issue-labeled`,
   `issue-commented` (names TBD) via `setScheduleTypes`.
2. Find emission points for each domain event:
   - created: `createIssue` service; assigned/labeled: issue update paths; commented:
     comment creation. Check how `recordStatusChange` fans out and mirror the pattern —
     there may already be a project-event bus (`onProjectEvent` in
     `modules/webhooks/emit.ts:69` — every project webhook event passes there). If
     webhook events cover these four, hooking `onProjectEvent` is the cleanest
     implementation — verify event coverage first.
3. `options` shape per schedule: `{ filter?: {...}, runCap?: number }` — validated by
   `setScheduleOptionsCheck`.
4. Issue filter: creator, state it left, or any filter of a saved view — implement in
   `setScheduleIssueFilter`; a saved-view filter reuses the existing view/filter model.
5. Agent-loop protection: skip when `actorUserId` is an agent bot (agents are never
   project owners and runs record the actor — check how CE marks agent-authored changes;
   `queueScheduleRuns` already takes `actorUserId`).
6. Run caps: count recent runs of the schedule before queueing (query `agent_run` by
   schedule id within a window).
7. UI: replace `ScheduleDialog` with one adding a type picker + per-type options
   (filter editor, cap input). The core dialog is the base to extend.
8. Copy/template support: `options` remap is handled by `setScheduleOptionsCheck`'s
   copy path — implement it there; no separate copy section needed unless workflows
   share the shape.

## Effort estimate

Medium — backend wiring is clear; the filter editor UI is the bulk. High automation
value, and it builds the exact seam knowledge workflows (the biggest feature) needs.
