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

export interface SlpUserConsoleEntry {
  teamId: number;
  teamRef: string;
  teamName: string;
  consoleOrigin: string | null;
  embedEnabled: boolean;
  passwordSyncEnabled: boolean;
  profileCount: number;
  canEdit: boolean;
}

export interface SlpConsoleConfig {
  consoleOrigin: string | null;
  embedEnabled: boolean;
  passwordSyncEnabled: boolean;
  profileCount: number;
  updatedAt: string | null;
}

export interface SlpConsoleProfile {
  id: string;
  serverId: string;
  label: string | null;
  trustFingerprint: string;
  hasPassword: boolean;
  trustedBy: string | null;
  trustedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SlpPairingPreview {
  serverId: string;
  relayEndpoint: string;
  useTls: boolean;
  minimumSecurityMode: 'protected' | null;
  daemonPublicKeyB64: string;
  trustFingerprint: string;
}

export interface SlpConsoleBootstrapToken {
  token: string;
  expiresAt: string;
}

export const listSlpConsoles = () => request<SlpUserConsoleEntry[]>('/slp/consoles');

export const getSlpConsole = (teamId: number) =>
  request<SlpConsoleConfig>(`/teams/${teamId}/slp/console`);

export const putSlpConsole = (
  teamId: number,
  body: { consoleOrigin?: string | null; embedEnabled?: boolean; passwordSyncEnabled?: boolean },
) =>
  request<SlpConsoleConfig>(`/teams/${teamId}/slp/console`, {
    method: 'PUT',
    body: JSON.stringify(body),
  });

export const listSlpConsoleProfiles = (teamId: number) =>
  request<SlpConsoleProfile[]>(`/teams/${teamId}/slp/console/profiles`);

export const previewSlpPairing = (teamId: number, pairingLink: string) =>
  request<SlpPairingPreview>(`/teams/${teamId}/slp/console/pairing/preview`, {
    method: 'POST',
    body: JSON.stringify({ pairingLink }),
  });

export const confirmSlpPairing = (
  teamId: number,
  body: {
    pairingLink: string;
    trustFingerprint: string;
    label?: string | null;
    password?: string | null;
  },
) =>
  request<SlpConsoleProfile>(`/teams/${teamId}/slp/console/pairing/confirm`, {
    method: 'POST',
    body: JSON.stringify(body),
  });

export const patchSlpConsoleProfile = (
  teamId: number,
  profileId: string,
  body: { label: string | null },
) =>
  request<SlpConsoleProfile>(
    `/teams/${teamId}/slp/console/profiles/${encodeURIComponent(profileId)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(body),
    },
  );

export const deleteSlpConsoleProfile = (teamId: number, profileId: string) =>
  request<void>(`/teams/${teamId}/slp/console/profiles/${encodeURIComponent(profileId)}`, {
    method: 'DELETE',
  });

export const createSlpConsoleBootstrap = (teamId: number) =>
  request<SlpConsoleBootstrapToken>(`/teams/${teamId}/slp/console/bootstrap`, {
    method: 'POST',
  });
