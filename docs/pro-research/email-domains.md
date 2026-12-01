# Email domains per workspace

Pro spec: "Choose which email domains can join this workspace. Only addresses at these
domains can be invited or added through SCIM, and invited people can sign up with them.
Leave empty to use the instance's domains. Current members keep their access."
Additionally (from SSO spec): domains can be **verified** — verification proves the
workspace owns the domain, the prerequisite for workspace SSO claiming addresses.

UI spec: `apps/web/src/features/teams/components/workspace/preview/WorkspaceEmailDomainsPreview.tsx`
— a single settings row with a domain input.

## What CE has

- Instance-level `allowedEmailDomains` in god mode — limits new accounts across email
  form, magic links, Google, OIDC; invites to outsiders refused
  (`EMAIL_DOMAIN_NOT_ALLOWED`); existing accounts unaffected.
- Enforcement seams already in place:
  - `setScimEmailPolicy` — `apps/api/src/modules/scim/email-policy.ts:10` — may a SCIM
    provider provision this address.
  - `setInviteEmailPolicy` — `apps/api/src/modules/invites/email-policy.ts:17`.
  - `setRegistrationEmailPolicy` — `packages/auth/src/instance.ts:129`.
- Web slot: owner-only workspace section `{ id: 'email-domains', icon: AtSign,
  group: 'settings' }`.

## Implementation plan

1. Schema: `workspace_email_domain` — id, workspace_id, domain (unique per workspace),
   verified_at null, verification token/method, created_at. For verification v1 can be
   manual/god-approved or DNS TXT check — decide scope; unverified domains still work
   for invite/SCIM restriction, verification only gates SSO.
2. Policies: install all three seam installers reading the workspace's domain list,
   falling back to the instance list when empty — exactly per the spec text.
   Workspace resolution: which workspace's list applies to an invite is the invite's
   workspace context; for SCIM the provider's workspace.
3. API routes: CRUD `/workspaces/:id/email-domains` + verify endpoint (owner only).
4. UI: replace preview — domain list with add/remove, verified badge, verify action.
5. Tests: invite allowed/refused per domain, SCIM provisioning refusal (400
   invalidValue), fallback to instance list, existing members unaffected.

## Effort estimate

Small — a CRUD + three one-line policy installs. Do it before SSO; pairs with SCIM.
