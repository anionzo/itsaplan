# Forms (public issue intake)

Pro spec: per-project public forms — "Let anyone with a link file an issue here."
- Table of forms: name, link `/p/forms/<slug>`, "Takes requests" switch, actions (copy
  link, embed widget snippet, edit, delete).
- Editor with 4 tabs: Form, Questions, Issue, Design. Question types: short text, long
  text, select, date; draggable ordering. **Name and email are always asked.**
- Issue tab: map answers to issue fields (title, description, priority, custom fields).
- Design tab: look/branding and language. Live preview beside the editor.
- A script tag embeds the form on a trusted external site.
- Workspace-level master switch (portal settings): off = forms and portals stop opening,
  nothing is deleted.

UI spec sources: `apps/web/src/features/settings/components/forms/` —
`SettingsFormsPreview.tsx`, `PreviewList`, `PreviewEditor`, `PreviewForm` in same folder.

## What CE has

- Rendering slot: project settings section after 'webhooks', admin-only —
  `{ slug: 'forms', icon: ClipboardList, resource: 'work_items', group: 'automation' }`
  in `useProjectSettingsSections`; routed by the `/settings/[section]` catch-all.
- Public page slot: `PublicPage` (`{ path: string[] }`) at `/p/[...path]` — session-free
  in `proxy.ts`, and `/p` is frameable by trusted sites (the embed path).
- Copy seam: `setCopySections` — forms live in a project, so project copy/templates
  should carry them.
- Permissions seam: `setPermissionExtensions` if forms need their own resource.
- Embed-site trust list exists in god mode (`embed-sites` route) — verify.

## Implementation plan

1. Schema: `form` — id, project_id, slug (unique), name, active, questions jsonb
   (ordered, typed), issue_mapping jsonb, design jsonb (colors, logo use, language),
   created_by. Submission writes straight to `createIssue` — no submissions table
   needed for v1 (submitter name/email go into the description or dedicated fields).
2. API: CRUD `/projects/:key/forms*` (admin), public read `GET /p/forms/:slug` (shape
   only, no auth) and `POST /p/forms/:slug/submissions` — rate-limited, validated,
   creates the issue through the same service path the app uses (sequence numbering,
   defaults). Label like `from-form` applied optionally per spec.
3. Permissions: manage forms = project admin or `work_items` settings governance; copy
   section registration so copies/templates carry forms.
4. Web: real section replacing preview — list + editor with 4 tabs + live preview.
   Public render component (session-free, works inside `/p` layout) + embed script
   generation (a small js snippet posting into an iframe — check how `/p` framing and
   `embed-sites` trust interact).
5. Workspace master switch interplay: belongs with portal settings — if portal feature
   not built yet, keep a forms-only master switch in workspace settings extras slot.
6. Tests: public submission creates issue with correct mapping; inactive form 404s;
   master switch off closes forms; embed framing headers.

## Effort estimate

Medium-large — two distinct surfaces (settings editor + public renderer) but no hard
architecture. High value for the help-desk use case; pair with portal.
