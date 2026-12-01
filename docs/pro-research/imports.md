# Jira import & Asana import

## Goal

A project admin imports a Jira (Cloud or Data Center) or Asana project with its history
— issues become work items, hierarchy/comments/attachments/worklogs preserved — through
the same connect → pick project → review → background job UX the CE imports use.
Verified against code 2026-12-01.

## Constraints and non-goals

- Never change the import pipeline phases — `discover → create → link → rewrite →
  attachments` do not change (worker AGENTS.md invariant). A new source is an adapter +
  mapping + registration + api routes + web tab, nothing else.
- Adapter and mapping import nothing from `@repo/db` — pure logic stays db-free.
- All source HTTP through `pinnedFetch` from `@repo/net` — SSRF guard, no exceptions.
- Only the worker decrypts job credentials — never route them through api domains.
- Non-goals: incremental/repeat sync (one-shot migration), importing into several
  projects at once, Jira Server ancient versions, write-back to source.

## What CE already has (verified)

- Registration seam: `registerImportSource(source, { buildReader(credential, config,
  jobId), projectKey(config) })` — `apps/worker/src/import-sources.ts`; builtin
  plane/linear/trello registered at module top level. Worker start seam documented in
  `start.ts`: registrations happen before `startWorkers()`.
- `SourceReader` contract — `apps/worker/src/reader.ts:69-94`: unpaginated small lists
  return `[]` when absent; optional `listIssueTypes/listInitiatives/listIssueWorklogs/
  listInitiativeAttachments`; `listIssues(cursor)` opaque-cursor paging; `getIssue`
  for resume; `resolveAttachmentDownload` fresh per download; throw
  `SourceRateLimitedError(retryAfterMs)` on 429 — waited out, never counts as attempt.
- Canonical model — `apps/worker/src/canonical.ts`: states (5 categories), labels,
  types, cycles, 10 custom-field types, checklists, attachments (sourceId only),
  worklogs (authorEmail must match a member), initiatives (**Jira epic is the canonical
  example**, line 101), comments (authorEmail/authorName/replyToSourceId), relations.
- Job machinery: 15 issues/tick in create, backoff to MAX_ATTEMPTS, rate-limit
  reschedule without attempts, pause/resume/cancel, audit of job endings.
- Api side copy-source: `apps/api/src/modules/import-export/linear.ts` —
  testConnection/preview/validation structure; `insertImportJob` at `service.ts:202`
  documented verbatim: "A build's own import routes call this for a source they add".
- Web copy-source: `SettingsImportExportLinear.tsx` — 3-step wizard, shared
  `SettingsImportExportMappingReview`. Slot: `useImportSources` entries
  `{ kind: 'source', key, label, Logo, Component: ComponentType<{ project }> }` —
  note the Logo must exist even before the tab is real (job cards use it).
- Feature coverage checklists written in the locked previews — the spec:
  - Jira: hierarchy/types/subtasks/links, epics as initiatives (optional), sprints as
    cycles, comments/attachments/inline images, worklogs+estimates, custom fields/
    components/versions, assignee/watcher matching.
  - Asana: subtasks/milestones/approvals/dependencies, sections as labels-or-initiatives
    (job config choice), columns from sections or a Status field, comments/attachments,
    logged time, tags as labels+custom fields, assignee/follower matching.

## What to build — per source (Jira first)

### T1 — worker adapter + mapping

- Files: `apps/worker/src/jira-adapter.ts` (JiraReader implements SourceReader +
  credential type), `apps/worker/src/jira-mapping.ts` (pure), entry in
  `import-sources.ts`, unit tests mirroring the linear adapter tests.
- Credential: `{ host, email, apiToken }` cloud / `{ baseUrl, pat }` DC — one shape
  with a discriminator.
- Jira specifics: REST v3 cloud / v2 DC; statuses→categories; sprints→cycles;
  epics→initiatives per job config; **ADF→markdown conversion is the biggest single
  lift** — evaluate a library before hand-rolling; attachments need auth headers —
  `AttachmentDownload.headers` exists for this (reader.ts:31); GDPR-hidden emails —
  fall back to the manual-match pattern (`TrelloImportConfig.memberEmails`).
- Rate limit: read `Retry-After`/rate headers like `linearRateLimitBackoffMs`.
- Done when: unit tests green on recorded fixtures of a small project.

### T2 — api routes

- Files: `apps/api/src/pro/import-jira.ts` mirroring `linear.ts`: test-connection
  (returns projects to pick), preview-states, job-field validation; createJob calls
  `insertImportJob` directly.
- Done when: api tests green (mirror `__tests__/unit/linear.test.ts`).

### T3 — web tab

- Copy `SettingsImportExportLinear.tsx`; Jira logo component; replace the locked entry
  in `useImportSources` override; i18n `settings.importExport` keys.
- Done when: browser walkthrough against a real test Jira instance or fixture server.

### T4 — Asana: repeat T1-T3

Same shape; config choice "sections as labels vs initiatives"; PAT credential.

## Behavior rules

- R1: people matched by email first, then name per the unmatchedUserPolicy job config;
  unmatched authors become `authorName` text, never fake accounts.
- R2: a rate limit never fails the job — waits out per contract.
- R3: rewrite phase makes no requests to the source (invariant).
- R4: project key prefix (KEY-123) comes from `projectKey(config)` — getting this wrong
  corrupts cross-reference rewriting; test it explicitly.

## Open questions

1. ADF conversion library → evaluate `adf-to-markdown`-type packages at T1; if none
   are maintained, hand-roll the 80% subset (paragraphs, headings, lists, mentions→text,
   links) — do not gold-plate.
2. Jira DC version range → support API v2 broadly; document tested versions; don't
   block on exotic versions.

## Verification

Worker unit tests (pure, no DB) per adapter+mapping with recorded fixtures; integration
through the existing pipeline tests; api unit tests. End-to-end: import a fixture
project into the dev instance and eyeball hierarchy, comments, attachments, worklogs.

## Permissions

| Action | Who | Enforcement |
| --- | --- | --- |
| Start an import into a project | `create` on the project — same as CE Trello/Linear imports | reuse the existing import route guards verbatim |
| Register the source (worker side) | instance-level, no user surface | `registerImportSource` in worker pro/index.ts |

- Imports run as the importing user — issues/comments carry their authorship where the
  source has no mapped user, matching existing import behavior.
- API keys/tokens for Jira/Asana are entry-time secrets: never stored beyond the import
  job lifetime (check how CE handles the Trello token — copy that).

## Effort and notes

Large each but low risk — pure mapping volume. Jira first (bigger lever). The pair are
good first candidates for parallel implementation once the Jira adapter establishes
the pattern. Estimate: Jira 1.5-2 weeks, Asana ~1 week after that.
