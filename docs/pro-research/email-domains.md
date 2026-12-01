# Email domains per workspace

## Goal

A workspace owner lists the email domains that may join their workspace: invites, SCIM
provisioning and sign-up-through-invite are restricted to those domains; domains can be
verified, which is the hard prerequisite for workspace SSO. Verified 2026-12-01.

## Constraints and non-goals

- Mirror the spec text verbatim: "Leave empty to use the instance's domains. Current
  members keep their access." — never retroactively kick anyone.
- Do not build SSO here — verification infrastructure is built to be consumed by the
  SSO spec later, but no SSO logic in this feature.
- Enforcement goes through the three existing seam installers only — never patch the
  invite/scim/registration services.
- Non-goals v1: DNS-verification auto-checker cron (manual verify action is enough),
  subdomain wildcard semantics (exact match after `@`, same as the instance list).

## What CE already has (verified)

- Instance-level `allowedEmailDomains` in god mode — exact-match after `@`; invites to
  outsiders refused `EMAIL_DOMAIN_NOT_ALLOWED`; existing accounts unaffected.
- The three seams:
  - `setScimEmailPolicy` — `apps/api/src/modules/scim/email-policy.ts:10`
  - `setInviteEmailPolicy` — `apps/api/src/modules/invites/email-policy.ts:17`
  - `setRegistrationEmailPolicy` — `packages/auth/src/instance.ts:129`
- UI spec: `WorkspaceEmailDomainsPreview.tsx` — single settings row with a domain input;
  i18n `sections.previews.emailDomains` spells out the semantics.
- Slot: owner-only workspace section `{ id: 'email-domains', icon: AtSign, group: 'settings' }`.

## What to build — tasks

### T1 — schema + api

- Table `workspace_email_domain`: id, workspace_id, domain, verified_at null,
  verification_token, created_at — unique (workspace_id, domain), lowercase normalized.
- Routes (owner only):
  ```
  GET/POST/DELETE /workspaces/:id/email-domains
  POST /workspaces/:id/email-domains/:domainId/verify
  ```
- Verification v1: DNS TXT `itsaplan-verify=<token>` lookup at verify time — one-shot
  check, no cron. If DNS lookup in the api is awkward, a manual god-approve flow is the
  fallback — decide at build; do not ship unverified "verified" badges.
- Done when: api tests pass.

### T2 — policy installs

- In `pro/index.ts`: install all three policies. Resolution logic: for an invite/SCIM
  provisioning with workspace context — if the workspace's list is non-empty, the
  address must match it; empty → defer to the instance list (existing behavior).
  Registration: only restricted when signing up through a workspace invite (the policy
  input must carry the invite context — verify what arguments the seams receive before
  writing; open question 1).
- Done when: tests below pass.

### T3 — UI

- Replace preview: domain list, add/remove, verified badge, verify action with
  instructions modal (the TXT record to set).
- Done when: browser walkthrough.

## Behavior rules

- R1: empty workspace list = instance list governs — no behavioral change for anyone.
- R2: existing members never lose access over a domain change.
- R3: exact match after `@`, case-insensitive, no wildcards.
- R4: a domain row is removable even when verified — removal just stops future grants.

## Open questions

1. Exact seam signatures (what context the invite/registration policies receive) →
   read the two files at T2 start; if the registration policy lacks workspace context,
   restrict only invite+SCIM paths in v1 and note the gap — do not patch auth internals.
2. DNS resolution inside Elysia api: node `dns/promises` is fine in Bun — verify at
   build; fallback is the manual flow above.

## Verification

Tests: invite allowed/refused per domain, SCIM provisioning refusal (400 invalidValue),
fallback to instance list, existing members unaffected, verify flow state transitions.

## Permissions

| Action | Who | Enforcement |
| --- | --- | --- |
| Add/remove/verify domains | Workspace owner only — domain control decides who may join | `workspaceOwner` guard |
| Be affected | Future invitees/SCIM provisioning only; existing members never | policy hooks, not membership rows |

- Verification is proof of control, not a permission: anyone can add a domain row, but
  it gates nothing until verified — hmm, correct that: UNVERIFIED domains still
  restrict invites (the list semantics), verification only unlocks SSO linking.
  State this precisely at build.

## Effort and notes

Small — 2-3 days. Ship before SSO; pairs naturally with SCIM (same release ideal).
