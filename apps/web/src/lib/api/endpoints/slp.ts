import { request } from '@/lib/api/core/client';
import { pageQuery, type Page, type PageParams } from '@/lib/api/core/paging';

export interface SlpHub {
  id: string;
  teamId: number;
  name: string;
  host: string;
  os: string;
  path: string | null;
  toolkitRemote: string | null;
  toolkitCommit: string | null;
  projects: string[];
  ownerKeyId: string | null;
  paseoServerId: string | null;
  paseoAppBaseUrl: string | null;
  lastSeenAt: string;
  sessionCounts: Record<string, number>;
  createdAt: string;
  updatedAt: string;
}

export interface SlpSession {
  hubId: string;
  teamId: number;
  agentId: string;
  host: string | null;
  projectKey: string | null;
  role: string | null;
  name: string | null;
  provider: string | null;
  model: string | null;
  thinking: string | null;
  parentAgentId: string | null;
  taskRef: string | null;
  reportPath: string | null;
  cwd: string | null;
  statusText: string | null;
  paseoWorkspaceId: string | null;
  state: string;
  issueId: number | null;
  issueKey: string | null;
  issueLinkLocked: boolean;
  startedAt: string;
  lastEventAt: string;
  archivedAt: string | null;
  updatedAt: string;
}

export interface SlpSessionListParams extends PageParams {
  hubId?: string;
  project?: string;
  role?: string;
  state?: string;
  issueId?: number;
  q?: string;
}

export interface SlpSessionTree {
  session: SlpSession;
  ancestors: SlpSession[];
  descendants: SlpSession[];
}

export interface SlpIssueOption {
  id: number;
  identifier: string;
  title: string;
  archived: boolean;
  projectId: number;
  projectKey: string;
}

export const listSlpHubs = (teamId: number) => request<SlpHub[]>(`/teams/${teamId}/slp/hubs`);

export const listSlpSessions = (teamId: number, params: SlpSessionListParams) =>
  request<Page<SlpSession>>(
    `/teams/${teamId}/slp/sessions${pageQuery(params, {
      hubId: params.hubId,
      project: params.project,
      role: params.role,
      state: params.state,
      issueId: params.issueId == null ? undefined : String(params.issueId),
      q: params.q,
    })}`,
  );

export const getSlpSessionTree = (teamId: number, hubId: string, agentId: string) =>
  request<SlpSessionTree>(
    `/teams/${teamId}/slp/hubs/${hubId}/sessions/${encodeURIComponent(agentId)}/tree`,
  );

export interface SlpHubPatch {
  paseoServerId?: string | null;
  paseoAppBaseUrl?: string | null;
  clearOwnerKey?: boolean;
}

export interface SlpSessionPatch {
  issueId?: number | null;
  issueLinkLocked?: boolean;
}

export const patchSlpHub = (teamId: number, hubId: string, patch: SlpHubPatch) =>
  request<SlpHub>(`/teams/${teamId}/slp/hubs/${hubId}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });

export const patchSlpSession = (
  teamId: number,
  hubId: string,
  agentId: string,
  patch: SlpSessionPatch,
) =>
  request<SlpSession>(
    `/teams/${teamId}/slp/hubs/${hubId}/sessions/${encodeURIComponent(agentId)}`,
    { method: 'PATCH', body: JSON.stringify(patch) },
  );

export const searchSlpIssues = (teamId: number, q: string) =>
  request<SlpIssueOption[]>(`/teams/${teamId}/slp/issue-options?q=${encodeURIComponent(q)}`);

export interface SlpConsoleConfig {
  consoleOrigin: string | null;
  embedEnabled: boolean;
  updatedAt: string | null;
}

export const getSlpConsole = (teamId: number) =>
  request<SlpConsoleConfig>(`/teams/${teamId}/slp/console`);

export const putSlpConsole = (
  teamId: number,
  body: { consoleOrigin?: string | null; embedEnabled?: boolean },
) =>
  request<SlpConsoleConfig>(`/teams/${teamId}/slp/console`, {
    method: 'PUT',
    body: JSON.stringify(body),
  });
