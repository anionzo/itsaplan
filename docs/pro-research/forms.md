# Forms (public issue intake)

## Goal

A project admin publishes public forms: anyone with the link (or a site embedding the
widget) fills in name, email and the configured questions, and each submission files an
issue in the project with the mapped fields. Verified against code 2026-12-01.

## Constraints and non-goals

- Never patch `createIssue` — call it as-is; custom fields go through
  `setIssueFieldValue` afterwards.
- Public routes must be mounted outside the planner session guard — like `/embed-sites`
  in `app.ts` (verify exact mount mechanics at L392 before writing; this is the
  non-session route problem in [architecture.md](architecture.md)).
- Every public write is rate-limited — copy `authRateLimitRules` in
  `packages/auth/src/index.ts:627-629`; unthrottled public issue creation is a
  spam/DoS hole.
- `form-action 'self'` in the CSP — submissions must go through `fetch`, never a form
  post (`utils/contentSecurityPolicy.ts`).
- SSRF is not directly relevant (no outbound fetch), but never trust client-supplied
  field ids — validate every mapped id belongs to the project.
- Non-goals: submissions table/listing in the app (issues are the record), file-upload
  questions, multi-page forms, portal integration (separate spec).

## What CE already has (verified)

- Slot: project settings section after 'webhooks', admin-only —
  `{ slug: 'forms', icon: ClipboardList, resource: 'work_items', group: 'automation' }`;
  routed by the `/settings/[section]` catch-all.
- Exact UI spec in `apps/web/src/features/settings/components/forms/` (4 files):
  - List columns: Form 32%, Link 32% (`/p/forms/<slug>`), "Takes requests" switch 14%,
    actions 22% — copy link (Link2), embed code (Code), edit (Pencil), delete (Trash2).
  - Editor: two-pane `md:grid-cols-[minmax(0,560px)_minmax(0,1fr)]` — config left, live
    preview right. Four tabs: `form`, `questions`, `issue`, `design`.
  - Question types: short text (`Type` icon), long text (`TextAlignStart`), select
    (`CircleChevronDown`), date (`CalendarDays`); draggable rows (GripVertical); "Name
    and email are always asked."
  - Public form layout: title+description, then "Your name" + "Email" first, then
    questions, submit.
- Public routing done: `/p` is in OPEN_PATHS and EMBEDDABLE_PATHS (`proxy.ts:21,30`);
  `PublicPage` receives `{ path: string[] }` — branch on `path[0] === 'forms'`.
  Frame trust fully exists: `readEmbedSites` → `GET /embed-sites` (public api route),
  god manages at `/god/embed-sites`, storage `app_setting` key `'embedSites'`.
- `createIssue(project, input, actorUserId?)` — `issues/service.ts:1133` — actor
  optional; a submission passes null. Input shape at L984-1000.
- `setIssueFieldValue` — `issues/index.ts:1054-1083`: `body.optionIds` for selects,
  typed `body.value` per type.
- `createComment` accepts `authorName` — `issues/activity.ts:335` — comment says
  verbatim it's for "someone writing in through a build's public page".
- Copy seam: `setCopySections` — `CopySection` contract in
  `modules/projects/copy-extension.ts` (key/requires/template/read/apply/contents);
  reference test `copy-extension.test.ts`. Web mirror `useCopySections`.
- i18n section keys exist: `sections.settings.forms` = "Let anyone with a link file an
  issue here."

## What to build — tasks

### T1 — schema + migration

- In our `BUILD_MIGRATIONS_DIR` folder (never `packages/db`):
  ```sql
  form: id, project_id FK cascade, slug text unique, name text, description text,
        active bool default true, design jsonb, questions jsonb, issue_mapping jsonb,
        target_column_id int, created_by, created_at, updated_at
  ```
  questions jsonb: `[{ id, type: 'text'|'longtext'|'select'|'date', title, required,
  options?: string[] }]`; issue_mapping: `{ priority?, labelIds?, typeId?, fieldValues:
  { fieldId, questionId }[] }`.
- Remember revision triggers if the revision engine covers extension tables — check
  `packages/db/AGENTS.md` first.
- Done when: migration applies on the dev DB.

### T2 — api module

- Files: create `apps/api/src/pro/forms/{index,model,service}.ts` + public routes file.
- CRUD under `:projectKey` — project-admin guard, e.g.:
  ```
  GET/POST   /projects/:projectKey/forms
  GET/PATCH/DELETE /projects/:projectKey/forms/:formId
  ```
- Public (mounted on `app`, outside planner — second one-line edit per architecture.md):
  ```
  GET  /p/forms/:slug            → public shape (no auth, no admin fields)
  POST /p/forms/:slug/submissions → 201 { issueIdentifier } — rate-limited
  ```
  Submission service: validate required questions and types → `createIssue` with
  `actorUserId: null` in the target column → `setIssueFieldValue` per mapping →
  `createComment` with `authorName` = submitter name when the design collects message
  text (or description mapping — decide per the Issue tab mapping, not both).
- Copy section: `key: 'forms'`, `requires: ['customFields', 'labels', 'states', 'issueTypes']`,
  remap column/type/field/label ids through `maps` in apply.
- Done when: api tests pass.

### T3 — web settings UI + public page

- Files: create components under `apps/web/src/pro/forms/`; register the real section in
  `useProjectSettingsSections` override; implement `PublicPage` branch for forms in the
  pro module; extend `useCopySections` with the forms checkbox.
- Copy the preview layouts exactly — they are the spec (list, 4-tab editor, preview).
- Embed snippet: iframe to `<app>/p/forms/<slug>` — framing trust already works.
- Done when: full flow in browser — create form, open public link logged-out, submit,
  issue appears.

## Behavior rules

- R1: disabled form (`active false`) or master switch off → public GET 404. Nothing is
  deleted.
- R2: name+email always required regardless of question config.
- R3: a submission never leaks project internals — public GET returns only the form
  shape, never member names/emails.
- R4: rate limit submissions per IP (copy auth rate-limit numbers).
- R5: downgrading (feature uninstalled) keeps forms stored but closed — the table is
  ours, so this is inherent; keep CE-style `supported` semantics in mind if upstream
  ever ships forms.

## Open questions

1. Workspace master switch ownership: the portal spec's "Public forms" switch gates
   forms too → if portal isn't built yet, ship a forms-only master switch in workspace
   settings through `WorkspaceSectionExtras`; when portal lands it adopts the same row.
2. Submitter identity storage: v1 — name/email into the issue description tail or a
   dedicated comment? → Decision: first comment on the issue with `authorName`,
   because the seam exists for exactly this; revisit if UX is odd.

## Verification

```bash
cd apps/api && bun test --env-file=../../.env.test src/pro/__tests__/forms.test.ts
```

Tests: CRUD admin/non-admin; public GET without session; disabled 404; required
validation; submission creates issue in configured column with labels+field values;
rate limiting; copy with forms selected remaps ids (mirror copy-extension.test.ts);
frame-ancestors CSP present on `/p/*` per god embed-sites setting.

## Permissions

| Action | Who | Enforcement |
| --- | --- | --- |
| Create/edit/delete forms of a project | NEW permission resource via `setPermissionExtensions` — decide name `forms`, default role gets read+create hmm — verify what CE permission extensions allow at build | the seam, not a patched matrix |
| View/submit a public form | Anyone with the link, no session | public route outside the planner session guard — CSRF/trusted-origin review needed (architecture.md open question) |
| Read submissions | project members with the forms permission `read` | same permission resource |

- Embedding is public-by-design: the embed script carries no auth, like `/share` links.
- Submissions create issues as the form's project — the actor reads as system/portal,
  never as the submitter (they have no account).

## Effort and notes

Medium-large — the editor UI is the bulk. Everything routes through existing seams;
the only architectural novelty is the second `app.ts` edit for public routes.
