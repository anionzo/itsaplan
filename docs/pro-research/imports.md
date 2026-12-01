# Jira import & Asana import

Pro spec:

**Jira** (v1.11.0 upstream): "Move a Jira Cloud or Data Center project with its
history." Issues, comments, work logs, files/attachments, sprints (→ cycles), custom
fields; **hierarchy (epic → story → subtask) becomes initiatives and nested subtasks**;
components, versions; assignees and watchers matched to project members. Same import job
UX as CE imports: connect, pick project, background job with numbered steps (finding
items, importing issues, linking, renumbering, copying attachments), pause/resume/cancel.

**Asana** (v1.12.0): tasks and subtasks, sections, tags, custom fields, comments,
dependencies, time entries, files. **Sections or a single-select field such as Status
become the board columns; people matched by email or name.** Milestones, approvals,
dependencies; sections as labels or initiatives.

UI spec sources: `SettingsImportExportJiraPreview.tsx` / `SettingsImportExportAsanaPreview.tsx`
+ shared `SettingsImportExportLockedPreview.tsx` — bullet lists spell out exact coverage.

## What CE has — most of the machinery

- `registerImportSource(source, { buildReader, projectKey })` in
  `apps/worker/src/import-sources.ts` — "A build adds its own sources before the worker
  starts". CE registers plane, linear, trello. Per worker AGENTS.md a new source needs:
  "a `SourceReader` adapter, an entry in import-sources.ts, api routes and a web form".
- Shared job machinery: walking source APIs, rate-limit backoff, numbered steps UI,
  pause/resume/cancel, attachment copying — `docs/dev/import-worker.md`.
- CE docs explicitly anticipate Jira: `docs/dev/plane-import-source-notes.md` notes "the
  same machinery Linear and Jira will need" and "a Jira-scale migration is hours".
- Web slot: `useImportSources` — `ImportSourceEntry` with
  `{ kind: 'source', key, label, Logo, Component: ComponentType<{ project }> }`;
  the Linear/Plane/Trello tabs are implementation templates.

## Implementation plan

1. Worker adapter per source: copy the Linear adapter (`linear-adapter.ts` /
   `linear-mapping.ts` pattern) — map Jira/Asana objects to the same intermediate model
   the phases consume.
   - Jira: REST API v3 (cloud) / v2 (DC) — issues + changelog, comments, worklogs,
     attachments, sprints, custom fields. Auth: email + API token (cloud) or PAT (DC).
   - Asana: REST API v1 — tasks, subtasks, sections, tags, custom fields, attachments.
     Auth: PAT.
2. API routes for source connection config + project picking (copy Linear routes).
3. Web tabs replacing the two locked previews — copy the Linear/Plane wizard (connect →
   pick project → review and import; jobs tracked in the shared job list keyed by
   source).
4. People matching: by email or name against project members.
5. Tests: fixture-driven — recorded API responses of small projects, verifying the
   mapping; the worker test suite pattern applies.

## Effort estimate

Large each but low architectural risk — pure volume: API coverage and field mapping.
Two separate projects; Jira first (bigger adoption lever). Good candidates for parallel
work once the first adapter establishes the pattern.
