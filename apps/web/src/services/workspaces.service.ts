import {
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import {
  addWorkspaceAdmin,
  createWorkspace,
  createWorkspaceScimToken,
  transferWorkspace,
  deleteWorkspace,
  getWorkspace,
  getWorkspaceScim,
  listWorkspaceManagerCandidates,
  listWorkspaceManagers,
  listWorkspaceProjectOptions,
  listWorkspaceScimGroups,
  listWorkspaces,
  removeWorkspaceAdmin,
  setWorkspaceScimGroupMappings,
  updateWorkspace,
  type WorkspacePatch,
  updateWorkspaceScim,
  getWorkspaceSlackSettings,
  updateWorkspaceSlackSettings,
  type WorkspaceSlackSettingsPatch,
  getWorkspaceDiscordSettings,
  updateWorkspaceDiscordSettings,
  type WorkspaceDiscordSettingsPatch,
  listWorkspaceAgentBudgets,
  listWorkspaceAgentBudgetPeople,
  createWorkspaceAgentBudget,
  updateWorkspaceAgentBudget,
  deleteWorkspaceAgentBudget,
  type WorkspaceAgentBudgetInput,
  listWorkspaceEmailDomains,
  addWorkspaceEmailDomain,
  removeWorkspaceEmailDomain,
  verifyWorkspaceEmailDomain,
  getWorkspaceDashboard,
  getWorkspaceAuditLog,
} from '@/lib/api/endpoints/workspaces';
import { qk } from '@/services/queryKeys';

export function useWorkspacesQuery() {
  return useQuery({ queryKey: qk.workspaces, queryFn: () => listWorkspaces() });
}

export function useWorkspaceQuery(workspaceId: number) {
  return useQuery({
    queryKey: qk.workspace(workspaceId),
    queryFn: () => getWorkspace(workspaceId),
  });
}

export function useCreateWorkspace() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (name: string) => createWorkspace(name),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.workspaces });
    },
  });
}

// Hands the workspace to one of its admins; the caller stays on as an admin, so both
// the workspace's own query and the list change for them.
export function useTransferWorkspace(workspaceId: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (userId: string) => transferWorkspace(workspaceId, userId),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.workspaces });
      void qc.invalidateQueries({ queryKey: qk.workspace(workspaceId) });
    },
  });
}

export function useUpdateWorkspace(workspaceId: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (patch: WorkspacePatch) => updateWorkspace(workspaceId, patch),
    onSuccess: (workspace) => {
      qc.setQueryData(qk.workspace(workspaceId), workspace);
      void qc.invalidateQueries({ queryKey: qk.workspaces });
    },
  });
}

// Its teams go with it, so the team list changes as well as the workspace list.
export function useDeleteWorkspace(workspaceId: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => deleteWorkspace(workspaceId),
    onSuccess: () => {
      qc.removeQueries({ queryKey: qk.workspace(workspaceId) });
      void qc.invalidateQueries({ queryKey: qk.workspaces });
      void qc.invalidateQueries({ queryKey: qk.teams });
    },
  });
}

export function useWorkspaceManagersQuery(workspaceId: number) {
  return useQuery({
    queryKey: qk.workspaceManagers(workspaceId),
    queryFn: () => listWorkspaceManagers(workspaceId),
  });
}

export function useWorkspaceManagerCandidatesQuery(workspaceId: number, search: string) {
  return useQuery({
    queryKey: qk.workspaceManagerCandidates(workspaceId, search),
    queryFn: () => listWorkspaceManagerCandidates(workspaceId, search),
    placeholderData: keepPreviousData,
  });
}

// The manager list, the candidates and the counter on the workspace all change with it.
function useManagerMutation<T>(workspaceId: number, write: (userId: string) => Promise<T>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: write,
    onSuccess: () => void qc.invalidateQueries({ queryKey: qk.workspace(workspaceId) }),
  });
}

export function useAddWorkspaceAdmin(workspaceId: number) {
  return useManagerMutation(workspaceId, (userId) => addWorkspaceAdmin(workspaceId, userId));
}

export function useRemoveWorkspaceAdmin(workspaceId: number) {
  return useManagerMutation(workspaceId, (userId) => removeWorkspaceAdmin(workspaceId, userId));
}

// SCIM provisioning: the token an identity provider authenticates with, and what the
// groups it pushes grant. A workspace's, or the instance's in god mode for null.
export function useWorkspaceScimQuery(workspaceId: number | null) {
  return useQuery({
    queryKey: qk.scim(workspaceId),
    queryFn: () => getWorkspaceScim(workspaceId),
  });
}

export function useUpdateWorkspaceScim(workspaceId: number | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (patch: { enabled: boolean }) => updateWorkspaceScim(workspaceId, patch),
    onSuccess: (data) => qc.setQueryData(qk.scim(workspaceId), data),
  });
}

export function useCreateWorkspaceScimToken(workspaceId: number | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => createWorkspaceScimToken(workspaceId),
    // The response is the token itself, not the settings, so the redacted view has
    // to be refetched for its new prefix.
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.scim(workspaceId), exact: true }),
  });
}

export function useWorkspaceScimGroupsQuery(workspaceId: number | null) {
  return useQuery({
    queryKey: qk.scimGroups(workspaceId),
    queryFn: () => listWorkspaceScimGroups(workspaceId),
  });
}

export function useSetWorkspaceScimGroupMappings(workspaceId: number | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      groupId: string;
      mappings: { projectId: number; role: 'owner' | 'member'; roleId: number | null }[];
    }) => setWorkspaceScimGroupMappings(workspaceId, input.groupId, input.mappings),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.scimGroups(workspaceId) }),
  });
}

// Every project a group may grant, for the group mapping picker.
export function useWorkspaceProjectOptionsQuery(workspaceId: number | null) {
  return useQuery({
    queryKey: qk.scimProjects(workspaceId),
    queryFn: () => listWorkspaceProjectOptions(workspaceId),
  });
}

// The Slack app the workspace's notifications go through. Saving it changes where the
// projects' Slack notifications go, so the members' accounts refetch.
export function useWorkspaceSlackSettingsQuery(workspaceId: number) {
  return useQuery({
    queryKey: qk.workspaceSlack(workspaceId),
    queryFn: () => getWorkspaceSlackSettings(workspaceId),
  });
}

export function useUpdateWorkspaceSlackSettings(workspaceId: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (patch: WorkspaceSlackSettingsPatch) =>
      updateWorkspaceSlackSettings(workspaceId, patch),
    onSuccess: (data) => {
      qc.setQueryData(qk.workspaceSlack(workspaceId), data);
      void qc.invalidateQueries({ queryKey: qk.slackAccounts });
      void qc.invalidateQueries({ queryKey: qk.notificationPreferences });
    },
  });
}

// The Discord application the workspace's notifications go through, the same way.
export function useWorkspaceDiscordSettingsQuery(workspaceId: number) {
  return useQuery({
    queryKey: qk.workspaceDiscord(workspaceId),
    queryFn: () => getWorkspaceDiscordSettings(workspaceId),
  });
}

export function useUpdateWorkspaceDiscordSettings(workspaceId: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (patch: WorkspaceDiscordSettingsPatch) =>
      updateWorkspaceDiscordSettings(workspaceId, patch),
    onSuccess: (data) => {
      qc.setQueryData(qk.workspaceDiscord(workspaceId), data);
      void qc.invalidateQueries({ queryKey: qk.discordAccount });
      void qc.invalidateQueries({ queryKey: qk.notificationPreferences });
    },
  });
}

// The email domains a workspace restricts invites and SCIM provisioning to, owner-only.
export function useWorkspaceEmailDomainsQuery(workspaceId: number) {
  return useQuery({
    queryKey: qk.workspaceEmailDomains(workspaceId),
    queryFn: () => listWorkspaceEmailDomains(workspaceId),
  });
}

export function useAddWorkspaceEmailDomain(workspaceId: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (domain: string) => addWorkspaceEmailDomain(workspaceId, domain),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.workspaceEmailDomains(workspaceId) }),
  });
}

export function useRemoveWorkspaceEmailDomain(workspaceId: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (domainId: number) => removeWorkspaceEmailDomain(workspaceId, domainId),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.workspaceEmailDomains(workspaceId) }),
  });
}

export function useVerifyWorkspaceEmailDomain(workspaceId: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (domainId: number) => verifyWorkspaceEmailDomain(workspaceId, domainId),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.workspaceEmailDomains(workspaceId) }),
  });
}

// The budgets on what the workspace's internal agents may spend, owner-written and
// read by the owner and admins.
export function useWorkspaceAgentBudgetPeopleQuery(workspaceId: number) {
  return useQuery({
    queryKey: ['workspace-agent-budget-people', workspaceId] as const,
    queryFn: () => listWorkspaceAgentBudgetPeople(workspaceId),
  });
}

export function useWorkspaceAgentBudgetsQuery(workspaceId: number) {
  return useQuery({
    queryKey: qk.workspaceAgentBudgets(workspaceId),
    queryFn: () => listWorkspaceAgentBudgets(workspaceId),
  });
}

export function useCreateWorkspaceAgentBudget(workspaceId: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: WorkspaceAgentBudgetInput) =>
      createWorkspaceAgentBudget(workspaceId, input),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.workspaceAgentBudgets(workspaceId) }),
  });
}

export function useUpdateWorkspaceAgentBudget(workspaceId: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      budgetId,
      ...patch
    }: {
      budgetId: number;
      capUsd?: number;
      period?: 'day' | 'week' | 'month';
    }) => updateWorkspaceAgentBudget(workspaceId, budgetId, patch),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.workspaceAgentBudgets(workspaceId) }),
  });
}

export function useDeleteWorkspaceAgentBudget(workspaceId: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (budgetId: number) => deleteWorkspaceAgentBudget(workspaceId, budgetId),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.workspaceAgentBudgets(workspaceId) }),
  });
}

export function useWorkspaceDashboardQuery(workspaceId: number) {
  return useQuery({
    queryKey: ['workspace-dashboard', workspaceId],
    queryFn: () => getWorkspaceDashboard(workspaceId),
  });
}

export function useWorkspaceAuditLogQuery(
  workspaceId: number,
  filter: { action?: string; from?: string; to?: string },
) {
  return useInfiniteQuery({
    queryKey: ['workspace-audit-log', workspaceId, filter],
    queryFn: ({ pageParam }) => getWorkspaceAuditLog(workspaceId, { ...filter, cursor: pageParam }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
}
