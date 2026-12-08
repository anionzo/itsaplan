import { request } from '@/lib/api/core/client';
import type { SlackApp, SlackAppPatch } from '@/lib/api/endpoints/slack';
import type { DiscordApp, DiscordAppPatch } from '@/lib/api/endpoints/discord';

export type WorkspaceRole = 'owner' | 'admin';

// A workspace the caller sees. `role` is null for somebody who is only in a team of it.
export interface WorkspaceSummary {
  id: number;
  name: string;
  role: WorkspaceRole | null;
  color: string | null;
  canCreateTeam: boolean;
  // Its owner has more workspaces than the instance allows one person: nothing in it opens.
  locked: boolean;
}

// Who creates teams in a workspace: the owner alone, the owner and admins, or anyone in
// one of its teams.
export type TeamCreation = 'owner' | 'managers' | 'members';

// `deletion` says whether the owner may delete it: `work` while a team of it holds a
// project or an AI agent. `maxConcurrentRuns` is its own run limit, 0 for none, and
// `maxConcurrentRunsCap` the highest the instance allows it, 0 for no ceiling.
// `sharingAvailable` is the instance's switch: off, the workspace's own do not apply.
export interface Workspace {
  id: number;
  name: string;
  role: WorkspaceRole;
  managerCount: number;
  color: string | null;
  teamCreation: TeamCreation;
  maxConcurrentRuns: number;
  maxConcurrentRunsCap: number;
  sharingAvailable: boolean;
  sharingEnabled: boolean;
  sharingTeamsOnly: boolean;
  sharingTeams: { id: number; name: string; selected: boolean }[];
  deletion: 'allowed' | 'work';
}

export interface WorkspacePatch {
  name?: string;
  color?: string | null;
  teamCreation?: TeamCreation;
  maxConcurrentRuns?: number;
  sharingEnabled?: boolean;
  sharingTeamsOnly?: boolean;
  sharingTeamIds?: number[];
}

export interface WorkspacePerson {
  userId: string;
  name: string;
  email: string;
  image: string | null;
}

export interface WorkspaceManager extends WorkspacePerson {
  role: WorkspaceRole;
}

export const listWorkspaces = () => request<WorkspaceSummary[]>('/workspaces');

export const createWorkspace = (name: string) =>
  request<Workspace>('/workspaces', { method: 'POST', body: JSON.stringify({ name }) });

export const transferWorkspace = (workspaceId: number, userId: string) =>
  request<void>(`/workspaces/${workspaceId}/transfer`, {
    method: 'POST',
    body: JSON.stringify({ userId }),
  });

export const getWorkspace = (workspaceId: number) =>
  request<Workspace>(`/workspaces/${workspaceId}`);

export const updateWorkspace = (workspaceId: number, input: WorkspacePatch) =>
  request<Workspace>(`/workspaces/${workspaceId}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });

export const deleteWorkspace = (workspaceId: number) =>
  request<void>(`/workspaces/${workspaceId}`, { method: 'DELETE' });

export const listWorkspaceManagers = (workspaceId: number) =>
  request<WorkspaceManager[]>(`/workspaces/${workspaceId}/managers`);

export const listWorkspaceManagerCandidates = (workspaceId: number, search: string) =>
  request<WorkspacePerson[]>(
    `/workspaces/${workspaceId}/managers/candidates?${new URLSearchParams({ search })}`,
  );

export const addWorkspaceAdmin = (workspaceId: number, userId: string) =>
  request<WorkspaceManager[]>(`/workspaces/${workspaceId}/managers`, {
    method: 'POST',
    body: JSON.stringify({ userId }),
  });

export const removeWorkspaceAdmin = (workspaceId: number, userId: string) =>
  request<void>(`/workspaces/${workspaceId}/managers/${userId}`, { method: 'DELETE' });

// SCIM provisioning of a workspace, or of the instance in god mode when `workspaceId` is
// null. The token is never returned, only its prefix; a new one is generated with
// createWorkspaceScimToken and shown once.
export interface WorkspaceScimSettings {
  enabled: boolean;
  hasToken: boolean;
  tokenPrefix: string;
  baseUrl: string;
}

// What a provisioned group grants: membership in a project, at a role. The group and
// its members come from the identity provider; the mappings are set here.
export interface WorkspaceScimGroupMapping {
  projectId: number;
  projectKey: string;
  projectName: string;
  role: 'owner' | 'member';
  roleId: number | null;
}

export interface WorkspaceScimGroup {
  id: string;
  displayName: string;
  externalId: string | null;
  memberCount: number;
  mappings: WorkspaceScimGroupMapping[];
}

// A project a group may grant, as the group mapping form picks it, with the roles of
// the team that owns it.
export interface WorkspaceProjectOption {
  id: number;
  key: string;
  name: string;
  roles: { id: number; name: string }[];
}

const scimPath = (workspaceId: number | null) =>
  workspaceId === null ? '/god/scim' : `/workspaces/${workspaceId}/scim`;

export const getWorkspaceScim = (workspaceId: number | null) =>
  request<WorkspaceScimSettings>(scimPath(workspaceId));

export const updateWorkspaceScim = (workspaceId: number | null, patch: { enabled: boolean }) =>
  request<WorkspaceScimSettings>(scimPath(workspaceId), {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });

// Returns the new token in the clear. It is shown once and cannot be read back.
export const createWorkspaceScimToken = (workspaceId: number | null) =>
  request<{ token: string }>(`${scimPath(workspaceId)}/token`, { method: 'POST' });

export const listWorkspaceScimGroups = (workspaceId: number | null) =>
  request<WorkspaceScimGroup[]>(`${scimPath(workspaceId)}/groups`);

export const setWorkspaceScimGroupMappings = (
  workspaceId: number | null,
  groupId: string,
  mappings: { projectId: number; role: 'owner' | 'member'; roleId: number | null }[],
) =>
  request<WorkspaceScimGroup>(`${scimPath(workspaceId)}/groups/${groupId}/mappings`, {
    method: 'PUT',
    body: JSON.stringify({ mappings }),
  });

export const listWorkspaceProjectOptions = (workspaceId: number | null) =>
  request<WorkspaceProjectOption[]>(`${scimPath(workspaceId)}/projects`);

// Whether the workspace's projects send Slack notifications, and through which app: the
// instance's, named by `instanceSlackTeamName` (null while god mode has none on), or the
// workspace's own (`own`).
export interface WorkspaceSlackSettings extends SlackApp {
  enabled: boolean;
  own: boolean;
  instanceSlackTeamName: string | null;
}

export interface WorkspaceSlackSettingsPatch extends SlackAppPatch {
  enabled: boolean;
  own: boolean;
}

export const getWorkspaceSlackSettings = (workspaceId: number) =>
  request<WorkspaceSlackSettings>(`/workspaces/${workspaceId}/slack-settings`);

export const updateWorkspaceSlackSettings = (
  workspaceId: number,
  patch: WorkspaceSlackSettingsPatch,
) =>
  request<WorkspaceSlackSettings>(`/workspaces/${workspaceId}/slack-settings`, {
    method: 'PUT',
    body: JSON.stringify(patch),
  });

// The same for Discord: the instance application, named by `instanceApplicationName` (null
// while god mode has none on), or the workspace's own (`own`).
export interface WorkspaceDiscordSettings extends DiscordApp {
  enabled: boolean;
  own: boolean;
  instanceApplicationName: string | null;
}

export interface WorkspaceDiscordSettingsPatch extends DiscordAppPatch {
  enabled: boolean;
  own: boolean;
}

export const getWorkspaceDiscordSettings = (workspaceId: number) =>
  request<WorkspaceDiscordSettings>(`/workspaces/${workspaceId}/discord-settings`);

export const updateWorkspaceDiscordSettings = (
  workspaceId: number,
  patch: WorkspaceDiscordSettingsPatch,
) =>
  request<WorkspaceDiscordSettings>(`/workspaces/${workspaceId}/discord-settings`, {
    method: 'PUT',
    body: JSON.stringify(patch),
  });

// An email domain a workspace restricts its invites and SCIM provisioning to. The
// verification token is shown to the owner for the DNS TXT record; `verified` means
// control of the domain is proven, which workspace single sign-on requires.
export interface WorkspaceEmailDomain {
  id: number;
  domain: string;
  verified: boolean;
  verificationToken: string;
  createdAt: string;
}

export const listWorkspaceEmailDomains = (workspaceId: number) =>
  request<WorkspaceEmailDomain[]>(`/workspaces/${workspaceId}/email-domains`);

export const addWorkspaceEmailDomain = (workspaceId: number, domain: string) =>
  request<WorkspaceEmailDomain>(`/workspaces/${workspaceId}/email-domains`, {
    method: 'POST',
    body: JSON.stringify({ domain }),
  });

export const removeWorkspaceEmailDomain = (workspaceId: number, domainId: number) =>
  request<void>(`/workspaces/${workspaceId}/email-domains/${domainId}`, { method: 'DELETE' });

export const verifyWorkspaceEmailDomain = (workspaceId: number, domainId: number) =>
  request<WorkspaceEmailDomain>(`/workspaces/${workspaceId}/email-domains/${domainId}/verify`, {
    method: 'POST',
  });

// A budget on what the workspace's internal agents may spend, in dollars per UTC day,
// week or month over one scope. `spentUsd` is what the scope spent in the current
// period; `scopeName` resolves the team, project or person the budget targets.
export interface WorkspaceAgentBudget {
  id: number;
  scopeType: 'workspace' | 'team' | 'project' | 'person';
  scopeId: string | null;
  scopeName: string | null;
  period: 'day' | 'week' | 'month';
  capUsd: number;
  spentUsd: number;
  createdAt: string;
}

export interface WorkspaceAgentBudgetInput {
  scopeType: WorkspaceAgentBudget['scopeType'];
  scopeId?: string;
  period: WorkspaceAgentBudget['period'];
  capUsd: number;
}

export const listWorkspaceAgentBudgetPeople = (workspaceId: number) =>
  request<WorkspacePerson[]>(`/workspaces/${workspaceId}/agent-budgets/people`);

export const listWorkspaceAgentBudgets = (workspaceId: number) =>
  request<WorkspaceAgentBudget[]>(`/workspaces/${workspaceId}/agent-budgets`);

export const createWorkspaceAgentBudget = (workspaceId: number, input: WorkspaceAgentBudgetInput) =>
  request<WorkspaceAgentBudget>(`/workspaces/${workspaceId}/agent-budgets`, {
    method: 'POST',
    body: JSON.stringify(input),
  });

export const updateWorkspaceAgentBudget = (
  workspaceId: number,
  budgetId: number,
  patch: { capUsd?: number; period?: WorkspaceAgentBudget['period'] },
) =>
  request<WorkspaceAgentBudget>(`/workspaces/${workspaceId}/agent-budgets/${budgetId}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });

export const deleteWorkspaceAgentBudget = (workspaceId: number, budgetId: number) =>
  request<void>(`/workspaces/${workspaceId}/agent-budgets/${budgetId}`, { method: 'DELETE' });

// The workspace dashboard aggregate. `agents.tokensPerDay` covers internal agents
// only: an external agent writes no traces.
export interface WorkspaceDashboard {
  summary: {
    teams: number;
    projects: number;
    people: number;
    agents: number;
    openIssues: number;
    storageBytes: number;
  };
  agents: {
    totals: { inputTokens: number; outputTokens: number; cost: number | null };
    tokensPerDay: { day: string; inputTokens: number; outputTokens: number; cost: number | null }[];
  };
  schedules: {
    id: number;
    name: string;
    agentName: string;
    projectId: number;
    nextRunAt: string | null;
  }[];
  timeLogged: { day: string; minutes: number }[];
  issueFlow: { week: string; created: number; closed: number }[];
  activeProjects: {
    id: number;
    key: string;
    name: string;
    teamId: number;
    lastActivityAt: string | null;
  }[];
  activeTeams: { id: number; name: string; lastActivityAt: string | null }[];
}

export const getWorkspaceDashboard = (workspaceId: number) =>
  request<WorkspaceDashboard>(`/workspaces/${workspaceId}/dashboard`);

// One audit row: who did what, on what, when, from which client. `actorName` is null
// for a user since deleted — the log outlives them.
export interface WorkspaceAuditEvent {
  id: number;
  actorUserId: string | null;
  actorName: string | null;
  action: string;
  targetType: string | null;
  targetId: string | null;
  metadata: Record<string, unknown> | null;
  client: string | null;
  ip: string | null;
  createdAt: string;
}

export interface WorkspaceAuditPage {
  items: WorkspaceAuditEvent[];
  nextCursor: string | null;
}

export const getWorkspaceAuditLog = (
  workspaceId: number,
  query: { cursor?: string; action?: string; from?: string; to?: string; limit?: number },
) => {
  const params = new URLSearchParams();
  if (query.cursor) params.set('cursor', query.cursor);
  if (query.action) params.set('action', query.action);
  if (query.from) params.set('from', query.from);
  if (query.to) params.set('to', query.to);
  params.set('limit', String(query.limit ?? 50));
  return request<WorkspaceAuditPage>(`/workspaces/${workspaceId}/audit-log?${params}`);
};

// A SAML or OIDC connection of the workspace, registered by its owner for a verified
// email domain. `type` is derived server-side from the stored configuration.
export interface WorkspaceSsoProvider {
  providerId: string;
  domain: string;
  type: 'saml' | 'oidc';
  issuer: string;
  domainVerified: boolean;
  createdAt: string;
}

export interface WorkspaceSsoProviderInput {
  domain: string;
  oidcConfig?: Record<string, unknown>;
  samlConfig?: Record<string, unknown>;
}

export const listWorkspaceSsoProviders = (workspaceId: number) =>
  request<WorkspaceSsoProvider[]>(`/workspaces/${workspaceId}/sso/providers`);

export const addWorkspaceSsoProvider = (workspaceId: number, input: WorkspaceSsoProviderInput) =>
  request<WorkspaceSsoProvider>(`/workspaces/${workspaceId}/sso/providers`, {
    method: 'POST',
    body: JSON.stringify(input),
  });

export const removeWorkspaceSsoProvider = (workspaceId: number, providerId: string) =>
  request<void>(`/workspaces/${workspaceId}/sso/providers/${encodeURIComponent(providerId)}`, {
    method: 'DELETE',
  });

// The workspace portal configuration. `slug` is null while the portal was never set up.
export interface WorkspacePortalConfig {
  enabled: boolean;
  name: string;
  slug: string | null;
  projectKey: string | null;
  targetColumnId?: number | null;
}

export const getWorkspacePortal = (workspaceId: number) =>
  request<WorkspacePortalConfig>(`/workspaces/${workspaceId}/portal`);

export const updateWorkspacePortal = (workspaceId: number, input: Partial<WorkspacePortalConfig>) =>
  request<WorkspacePortalConfig>(`/workspaces/${workspaceId}/portal`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
