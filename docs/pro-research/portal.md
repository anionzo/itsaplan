# Portal (requests portal / help desk)

## Goal

Each workspace can open a public requests portal: outsiders sign in with a code emailed
to them, file requests (which become issues), follow status and conversation, and reply
— replies become issue comments, and requesters get emailed when the team answers.
Verified against code 2026-12-01.

## Constraints and non-goals

- **Highest-security feature in the program**: public-facing auth + public writes.
  Rate-limit every public endpoint; never leak member data, internal comments, or other
  requesters' requests; hash portal tokens at rest.
- Portal users are NOT better-auth accounts — never create user rows for requesters
  (breaks seats, registration modes, SCIM semantics). Greenfield scoped tokens.
- Never reuse the magic-link plugin directly — it creates real accounts
  (`packages/auth/src/index.ts:983-996` + registration gate). Copy its patterns
  (hashed tokens, rate limits), not the plugin.
- Public routes mount outside planner, same as forms — architecture.md.
- Email sending must use the outbox (`notification_delivery`), never inline SMTP calls
  in request handlers.
- Non-goals v1: custom domain per portal (slug path is enough), SLAs/escalations,
  portal branding beyond name+logos, internal-note/visible-reply split UX beyond a
  simple flag.

## What CE already has (verified)

- UI spec — `sections.previews.portal` + `WorkspacePortalPreview.tsx`: workspace-owner
  settings section with master "Public forms" switch (off → forms+portals stop opening,
  nothing deleted), display Name (empty = workspace name), custom Address/slug (default:
  workspace number), portal link + copy button, logo light/dark.
- Onboarding spec: "Each request becomes an issue, and the sender gets an email when
  someone replies."
- Public routing/framing: `/p` open+embeddable, `PublicPage` slot — same as forms.
- Email machinery:
  - `packages/mailer` `sendEmail`, `composeEmail` (`packages/auth/src/mail.ts:27`).
  - **`setExtraEmailTemplates`** (`packages/mailer/src/templates/catalog.ts:96`) — our
    portal templates get the god-mode editor, layout, and 13 languages free.
  - Outbox: insert `notification_delivery` rows (`notifications/outbound.ts`
    `enqueueOutbound` — recipient is a string, email address works, no account needed);
    worker drains them. Portal rows carry pre-composed `{subject, text, html, url}`.
- `createComment` accepts `authorName` (`issues/activity.ts:335`) — outsider replies.
- Patterns to copy for the code flow: hashed verification tokens
  (`storeToken: 'hashed'`), `authRateLimitRules`.
- Workspace section slot `{ id: 'portal', icon: Globe, group: 'settings' }` owner-only.

## What to build — tasks

### T1 — schema + requester auth

- Tables:
  ```
  workspace_portal: workspace_id unique, enabled, name, slug unique, logo_light_media,
                    logo_dark_media, forms_master_switch
  portal_requester: id, workspace_id, email, name, created_at  (unique workspace+email)
  portal_code:      id, requester_id, code_hash, expires_at, attempts, consumed_at
  portal_session:   id, requester_id, token_hash, expires_at, created_at
  portal_request:   id, issue_id unique, requester_id, created_at  (links issue↔requester)
  ```
- Comment visibility: add `external boolean default false` on the comment/activity row —
  **this is a core-schema-adjacent change**; prefer our own side table
  `portal_visible_comment(comment_id)` to keep zero upstream diff (decision — see open
  question 1).
- Code flow endpoints (public, rate-limited):
  ```
  POST /p/portal/:slug/code     { email } → always 204 (never reveal existence)
  POST /p/portal/:slug/session  { email, code } → { token } — hashes compared, attempts capped
  ```
  Session token: random 32 bytes, stored hashed, 30-day expiry, sent as bearer on
  portal API calls.

### T2 — portal api

- Public, all scoped to the requester's own rows:
  ```
  GET  /p/portal/:slug                    → portal display config (name, logos, enabled)
  GET  /p/portal/:slug/requests           → my requests (paged)
  POST /p/portal/:slug/requests           → create → issue in the configured project/column
  GET  /p/portal/:slug/requests/:id       → one request + external comments only
  POST /p/portal/:slug/requests/:id/replies → createComment(authorName) + mark external
  ```
- Team side: a "email to requester"/visible-reply action on issue comments — simplest
  v1: comments in a request-linked issue can be flagged external at creation; worker
  emails the requester on new external comments and on their own reply confirmation.
- Email templates via `setExtraEmailTemplates`: `portalCode`, `portalReply`,
  `portalRequestReceived` — translations in `packages/mailer/src/templates/texts/*.ts`
  (13 locales — budget time; en-only with fallback acceptable v1, decide openly).
- Done when: end-to-end test — outsider requests code, signs in, files request, team
  replies, requester emailed, requester replies, comment appears with authorName.

### T3 — UIs

- Workspace settings section replacing preview: master switch, name, slug, link+copy,
  logo uploads (reuse attachment/media machinery).
- Public portal pages in `/p/portal/...`: sign-in (email→code), request list, new
  request form, request detail with conversation. Branded with portal name/logo.
- Done when: browser walkthrough logged-out.

## Behavior rules

- R1: code request always 204 — never enumerate registered emails.
- R2: a requester sees only their own requests — every query scoped by requester_id.
- R3: internal comments never leave the app — only rows marked external are readable
  through portal routes and emailed.
- R4: master switch off → portal pages and forms close with a friendly state, no data
  loss.
- R5: portal tokens hashed at rest, expiry enforced server-side, one active code at a
  time per requester (new code invalidates old).

## Open questions

1. Comment visibility storage: side table `portal_visible_comment` (zero upstream diff)
   vs column on the activity row (cleaner reads, small upstream patch) → prefer side
   table v1; revisit if joins get awkward.
2. Which project/column receives portal requests → per-workspace default + per-project
   forms? v1: requests file through the forms machinery (dependency!) — a portal
   without forms needs one built-in "contact" form per workspace. Decision: build
   forms first, portal consumes it; the built-in form is a form row seeded per workspace.
3. non-en locales for email templates → ship en with fallback v1; community translates
   later; note in release notes.

## Verification

Api integration tests: full code/session flow, scoping isolation (two requesters),
rate limits, master switch behavior, email outbox rows created, external-only comment
visibility. Security review pass mandatory before shipping (public attack surface) —
run the repo's security-audit skill on the diff.

## Permissions

| Action | Who | Enforcement |
| --- | --- | --- |
| Configure the portal (workspace-level) | Workspace owner + admins | `workspaceManager` macro |
| Browse/submit on the portal | Anyone with the address, no session | public routes — same CSRF review as forms |
| Track own requests | Email-verified guest identity, no account | magic-link style token — verify what the spec preview implies at build |

- Portal users are NOT workspace members and never appear in member lists.
- Portal-originated issues carry a source marker so agents/automation can treat them
  distinctly (decide at build, do not invent a parallel user type).

## Effort and notes

Large — two weeks-ish with the security hardening. Depends on forms. The email
infrastructure being pre-built is what makes it feasible at all.
