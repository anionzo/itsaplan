# SSO per workspace (SAML + OIDC)

## Goal

A workspace owner connects their identity provider (SAML or OIDC); members sign in
through it; owners can require it. Depends on email-domains (verified-domain ownership).
Verified 2026-12-01.

## Constraints and non-goals

- NEVER let an IdP claim email addresses of a domain the workspace has not verified —
  `packages/auth/AGENTS.md` warns exactly this. Hard dependency on the email-domains
  feature's verification infrastructure.
- Do not modify better-auth internals — plug in at the config/hook level and through the
  `SignInExtras`/`SignInPage` slots.
- Non-goal v1: SCIM+SSO combined enforcement nuances beyond the basics, IdP-initiated
  SAML, multiple IdPs per workspace.

## What CE already has (verified)

- Instance-level OIDC exists in packages/auth — the pattern for provider config,
  callback routes and account linking is there to copy. Exact wiring re-verified at build
  (agent report pending — check packages/auth/src for oidc/genericOAuth plugin usage).
- Slots: `ce/SignInExtras.tsx` rendered in `AuthLoginAlternatives.tsx`;
  `/login/[name]/page.tsx` route exists for provider-specific sign-in pages.
- UI spec: `WorkspaceSsoPreview.tsx` + i18n `sections.previews.sso` — exact field set.
- `docs/dev/auth.md` documents what the sign-in methods architecture supports.
- Slot: owner-only workspace section `{ id: 'sso', group: 'settings' }`.

## What to build — tasks

### T1 — provider config model + api

- Table `workspace_sso_provider`: id, workspace_id, type (saml|oidc), name, config jsonb
  (encrypted at rest — reuse @repo/crypto), domain_id FK → workspace_email_domain
  (must be verified), enabled, created/updated.
- CRUD routes owner-only; refuse enabling when the linked domain is not verified.
- Done when: api tests pass.

### T2 — sign-in flow

- OIDC: per-workspace client registration — discover how instance OIDC plugs into
  better-auth and replicate per-workspace dynamically (open question 1 — the hardest part).
- SAML: pick a library compatible with Bun (verify node-saml works under Bun; fallback
  is implementing the SAML response validation manually — large; spike this FIRST before
  committing to the feature timeline).
- Sign-in routing: email entered at login → domain match → redirect to workspace IdP;
  `SignInExtras` renders "Sign in with {provider}" entries; `/login/[name]` pages.
- Account linking: match on verified email; never auto-create accounts outside
  invite/SCIM rules.
- 'Require SSO' enforcement: hook where sessions are created — members of the domain
  must use SSO, owners exempt (lockout protection).
- Done when: end-to-end test with a mock OIDC provider.

### T3 — UI

- Replace preview: provider list, SAML/OIDC setup forms per spec fields, domain linking,
  enable toggle, require-SSO toggle with warning copy.
- Done when: browser walkthrough.

## Behavior rules

- R1: an unverified domain can never be linked to a provider — enforced server-side.
- R2: disabling a provider never locks out existing sessions; it blocks new sign-ins.
- R3: workspace owners are always exempt from require-SSO.
- R4: removing a verified domain that a provider depends on is refused until the
  provider is re-linked or deleted.

## Open questions

1. How better-auth supports dynamic/per-workspace providers → read the instance OIDC
   wiring first; if providers are static config, the fork may need a generic-oauth
   catch-all route that resolves the workspace by state param — design at build.
2. SAML under Bun → spike before scoping; if node-saml fails, consider OIDC-only v1
   with SAML deferred — most enterprises now offer OIDC.

## Verification

Tests: domain-verification enforcement, sign-in redirect, account linking, require-SSO
exemptions, provider disable behavior. Browser: full round-trip with a test IdP
(e.g. a keycloak docker container).

## Effort and notes

Large — multi-week; the riskiest feature after workflows. Phase 3, after email-domains.
Spike SAML-in-Bun and dynamic-provider feasibility BEFORE committing to a timeline.
