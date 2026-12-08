import { setPersonalWorkspaces, setWorkspaceScim, extendAuth } from '@repo/auth';
import { setOwnedWorkspaceLimit } from '#shared/limits';
import { setPermissionExtensions } from '#shared/permissions';
import { installScheduleIssueEvents } from './schedule-issue-events';
import { installEmailDomainPolicies } from './email-domains';
import { installAgentBudgets } from './agent-budgets';
import { installHttpTools } from './http-tools';
import { installAuditLog } from './audit-log';
import { installWorkflowTriggers } from './workflows/triggers';

// The fork's extension root: every seam installer and route module of this build
// installs from here. app.ts imports this module once, and module evaluation order
// puts the registrations before the planner chain composes. CE's test suite asserts
// CE defaults (one workspace per person), so the installers run only outside tests —
// a test of fork behavior calls the installer itself, as CE's own seam tests do.
// SSO provider mutation endpoints answer only through the pro routes, which gate on
// workspace ownership and a verified domain. Server-side auth.api calls still pass.
extendAuth({
  disabledPaths: ['/sso/register', '/sso/update-provider', '/sso/delete-provider'],
});

if (process.env.NODE_ENV !== 'test') {
  setOwnedWorkspaceLimit(0);
  setPersonalWorkspaces(true);
  setWorkspaceScim(true);
  installScheduleIssueEvents();
  installEmailDomainPolicies();
  installAgentBudgets();
  installHttpTools();
  installAuditLog();
  installWorkflowTriggers();
  setPermissionExtensions([
    { resource: 'slp_registry', from: 'ai_agents', actions: ['read', 'edit'] },
  ]);
}
