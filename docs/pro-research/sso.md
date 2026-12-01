# SSO per workspace

Pro spec: per workspace, SAML **or** OIDC against any IdP (Okta screenshot). Fields:
Email domains, Sign-in URL (entryPoint), Provider entity ID, Signing certificate, ACS
URL, SP entity ID and metadata. A **"Require SSO"** toggle forces SSO for the
workspace's members. Sign-in through it joins the account holding the address — safe
because domain verification proved ownership.

UI spec: `apps/web/src/features/teams/components/workspace/preview/WorkspaceSsoPreview.tsx`.

## What CE has

- Instance-level OIDC (one provider) + Google + passkeys + magic links + password, all
  through better-auth. No SAML anywhere.
- Sign-in UI slots: `SignInExtras` (`{ pending, email? }` — rendered among sign-in
  methods and on the invite screen) and `SignInPage` (`/login/<name>` — per-workspace
  sign-in page). Both are the exact integration surface.
- Warning in `packages/auth` docs: a per-workspace OIDC provider must not trust
  unverified domains — hence the hard dependency on the email-domains feature.
- `setRegistrationAdmission` (`packages/auth/src/instance.ts:149`) — lets a build's
  provider create accounts on a closed instance.
- Workspace section slot `{ id: 'sso', icon: KeyRound, group: 'settings' }` owner-only.

## Implementation plan

1. Depends on email-domains (verified domains) — build that first.
2. Schema: `workspace_sso_provider` — workspace_id (unique), protocol (saml/oidc),
   domains, entrypoint/config jsonb, certificate, enabled, require_sso, created_at.
   Secrets encrypted.
3. SAML: pick a library — `node-saml` (passport-saml successor) is the standard. OIDC
   per workspace: better-auth generic OIDC is instance-scoped; per-workspace needs a
   custom callback flow — read `docs/dev/auth.md` thoroughly before designing.
4. Flow: `/login/<workspace-slug>` renders `SignInPage` → button redirects to IdP →
   ACS/callback endpoint validates → match email domain to verified domains → sign into
   the account holding the address (create if registration admission allows).
5. Require SSO enforcement: session creation hook refusing password/magic-link sign-in
   for members of workspaces with require_sso (except workspace owner recovery path —
   decide).
6. Workspace settings UI replacing the preview: the six fields + enable/require toggles.
7. Tests: full SAML flow with a test IdP fixture, domain mismatch refusal, require-SSO
   enforcement, account joining semantics.

## Effort estimate

Large — the hardest auth work in the list, enterprise-grade correctness required. Do it
late; most self-hosters don't need it. Skip SAML v1 and ship OIDC-only first if demand
is uncertain.
