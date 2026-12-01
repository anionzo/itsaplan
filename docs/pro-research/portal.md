# Portal (requests portal / help desk)

Pro spec: one requests portal per workspace — "A help desk inside your tracker. Like
Zendesk, but without a second tool."
- External clients (no account) sign in with **a code emailed to them**.
- They see "My requests": status of each request and the conversation; they can reply,
  and **each reply becomes a comment on the issue**.
- Team-side: internal comments can be **emailed to the requester**; clients are emailed
  when someone replies.
- Workspace settings: master "Public forms" switch, portal display name, custom
  address/slug ("Until you set one, it opens at the workspace's number"), portal link
  with copy button, logo for light and dark themes.
- Runs "on your domain".

UI spec source: `apps/web/src/features/teams/components/workspace/preview/WorkspacePortalPreview.tsx`
+ onboarding portal slide: "Put a form on your site or give clients a portal. Each
request becomes an issue, and the sender gets an email when someone replies."

## What CE has

- Public page slot: `PublicPage` (`{ path: string[] }`) at `/p/[...path]` — session-free,
  frameable per proxy.ts rules. Portal pages render here.
- Workspace section slot `{ id: 'portal', icon: Globe, group: 'settings' }` owner-only.
- Email machinery: packages/mailer + worker notification delivery (templates catalog in
  `packages/mailer/src/templates/catalog.ts`).
- Magic-link sign-in exists in better-auth config — the emailed-code pattern is close;
  whether it can be reused for account-less outsiders needs verification (portal users
  are NOT app accounts — they must not get full app access).
- Comments on issues — full machinery exists in the app.

## Implementation plan (draft — awaiting deeper verification)

1. Schema: `portal_request` or reuse issue directly with a marker — likely: issues
   created through forms/portal carry `portal_email` + requester identity in a side
   table `portal_requester` (email, workspace scope, verified). Portal sessions: own
   token mechanism, NOT better-auth accounts — a signed token in the emailed code flow,
   scoped to read/comment only their own requests.
2. API: public routes under `/p/portal/<workspace-slug>` — request code (email),
   verify code, list my requests, read one, reply. All rate-limited, session-free,
   hardened — this is the most attack-exposed surface we build.
3. Comment bridging: when a portal reply arrives, create the issue comment attributed to
   a synthetic/external author representation. When a member comments (or a designated
   "reply to requester" action fires), worker emails the requester. Decide the UX: Pro
   seems to have explicit "email to client" action on comments rather than sending all.
4. Worker: email templates for code, new-reply notification.
5. Web: workspace portal settings section replacing preview; public portal pages (sign
   in, list, detail) in the `/p` layout using the workspace's branding.
6. Depends on: forms (requests enter as issues) — or a simpler built-in request form
   per project for v1.

## Effort estimate

Large — public-facing auth + email loop + new UI surfaces. Also the highest security
burden of all features. Build after forms.
