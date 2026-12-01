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
- UI spec VERIFIED: preview fields are domains, entryPoint (Sign-in URL), entityId,
  certificate (signing cert, tall), acsUrl, spEntityId — SAML shape only, two halves:
  "what your IdP gives you / what you give the IdP". Matches @better-auth/sso registration
  1:1. Section `sso` is owner-only already in ce/useWorkspaceSections.ts:60.
- `docs/dev/auth.md` documents what the sign-in methods architecture supports.
- Slot: owner-only workspace section `{ id: 'sso', group: 'settings' }`.

## What to build — tasks

### T1 — provider config model + api

- Table `workspace_sso_provider`: id, workspace_id, type (saml|oidc), name, config jsonb
  (encrypted at rest — reuse @repo/crypto), domain_id FK → workspace_email_domain
  (must be verified), enabled, created/updated.
- CRUD routes owner-only; refuse enabling when the linked domain is not verified.
  COPY THE SCIM TEMPLATE EXACTLY: app_secret key per workspace, redacted mirror,
  owner-only macro, routes 403ing in CE — modules/workspaces/index.ts:247-356 is the
  reference implementation.
- Done when: api tests pass.

### T2 — sign-in flow

- VERIFIED GAME-CHANGER: `@better-auth/sso` exists (versioned alongside better-auth,
  repo already pins better-auth 1.7.16) — runtime-registered OIDC AND SAML 2.0 providers,
  one row per connection, SP+IdP-initiated SAML, DNS domain verification BUILT IN,
  ACS at /sso/saml2/sp/acs/{providerId}. Adopt it — do not hand-roll SAML. Inject via
  the existing `extendAuth({plugins, schema})` mechanism in packages/auth; adding the
  plugin changes auth tables → `bun run auth:generate` + migration (schema merge hook
  already supports extra tables).
- VERIFIED core anticipation: `PROVIDER_RETURN = /\/(callback|acs)\//` in
  packages/auth/src/index.ts:398 already anticipates SAML ACS paths.
- The instance OIDC provider-via-proxy pattern (lines 320-385) shows how runtime config
  rebuilds providers — copy the refresh mechanics if needed.
- GAP: `extendAuth` accepts only plugins/schema/disabledPaths/password — no hooks or
  databaseHooks extension. Require-SSO enforcement needs exactly that: extend
  extendAuth in the fork (small core-adjacent edit in packages/auth — acceptable, it is
  a seam by design).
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

## Permissions

| Action | Who | Enforcement |
| --- | --- | --- |
| Configure SSO providers | Workspace owner only — mirrors SCIM, the IdP decides access | `workspaceOwner` guard, copy the `workspaceScim` macro shape |
| Require-SSO toggle | owner only; owners themselves EXEMPT (lockout protection) | enforcement hook checks role |
| Sign in via the provider | Anyone whose verified-domain email matches | better-auth flow, no workspace membership required at sign-in |

- The security invariant outranks every convenience: a provider may only claim
  addresses of a DNS-verified domain. Instance-level OIDC is safe because the instance
  owner owns it; per-workspace providers are not, absent verification (docs/dev/auth.md
  warning verbatim).
- SCIM-provisioned users sign in through SSO when both exist — the two features share
  the verified-domain foundation but enforce independently.

## Effort and notes

Medium-large — much cheaper than first estimated because @better-auth/sso covers SAML+
OIDC+domain-verification. Remaining work: extendAuth hooks extension, per-workspace
routing/registration, require-SSO enforcement, UI. Still phase 3 after email-domains —
the security constraint stands: never let an unverified domain's addresses be claimed.
