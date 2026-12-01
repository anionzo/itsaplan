import { request } from '@/lib/api/core/client';
import { pageQuery, type Page, type PageParams } from '@/lib/api/core/paging';

// A configured tool: a catalog tool (toolKey) bound to an integration credential, or
// to none when its integration needs no credential, or a tool an extension defines
// (`source`), named and enriched with its integration and the credential's label for
// display. (Distinct from AgentTool, which is a built-in
// capability tool in the agent's Actions list.)
export interface ConfiguredTool {
  id: number;
  teamId: number;
  toolKey: string;
  credentialId: number | null;
  integrationKey: string;
  credentialLabel: string | null;
  label: string;
  description: string | null;
  source: string | null;
  // False for a tool this instance does not have: no agent gets it.
  supported: boolean;
  createdAt: string;
}

export interface NewConfiguredToolInput {
  toolKey: string;
  credentialId?: number;
}

// What the tool list asks for: the window, a search over the tool name, its group and its
// integration, and the tools of some integrations or sources (`groups`).
export interface ConfiguredToolListParams extends PageParams {
  search?: string;
  groups?: string[];
}

// Configured tools: a team's tools bound to a credential, and the tools enabled on
// one agent. The tool catalog itself comes from the integrations catalog.
export const listConfiguredTools = (teamId: number, params: ConfiguredToolListParams) =>
  request<Page<ConfiguredTool>>(
    `/teams/${teamId}/agent-tools${pageQuery(params, { search: params.search, group: params.groups?.join(',') })}`,
  );

// The whole list, which the agent editor's tool picker and the tool dialog need
// entire.
export const listConfiguredToolOptions = (teamId: number) =>
  request<ConfiguredTool[]>(`/teams/${teamId}/agent-tools/options`);

export const createConfiguredTool = (teamId: number, input: NewConfiguredToolInput) =>
  request<ConfiguredTool>(`/teams/${teamId}/agent-tools`, {
    method: 'POST',
    body: JSON.stringify(input),
  });

export const deleteConfiguredTool = (teamId: number, agentToolId: number) =>
  request<void>(`/teams/${teamId}/agent-tools/${agentToolId}`, { method: 'DELETE' });

export const listAgentToolLinks = (teamId: number, agentId: number) =>
  request<ConfiguredTool[]>(`/teams/${teamId}/ai-agents/${agentId}/tool-configs`);

export const setAgentTools = (teamId: number, agentId: number, agentToolIds: number[]) =>
  request<ConfiguredTool[]>(`/teams/${teamId}/ai-agents/${agentId}/tool-configs`, {
    method: 'PUT',
    body: JSON.stringify({ agentToolIds }),
  });

// A team's own HTTP tool definition, beside the configured row the core lists. Fixed
// parameter values reach the client only for the team's editors; agents never see them.
export interface HttpToolParam {
  name: string;
  location: 'query' | 'body' | 'path';
  fixed: boolean;
  value?: string;
}

export interface HttpToolDefinition {
  id: number;
  toolKey: string;
  credentialId: number | null;
  label: string;
  description: string;
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  path: string;
  staticHeaders: Record<string, string>;
  params: HttpToolParam[];
  createdAt: string;
}

export interface HttpToolInput {
  label: string;
  description?: string;
  method: HttpToolDefinition['method'];
  path: string;
  credentialId?: number | null;
  staticHeaders?: Record<string, string>;
  params: HttpToolParam[];
}

export const listHttpTools = (teamId: number) =>
  request<HttpToolDefinition[]>(`/teams/${teamId}/http-tools`);

export const createHttpTool = (teamId: number, input: HttpToolInput) =>
  request<HttpToolDefinition>(`/teams/${teamId}/http-tools`, {
    method: 'POST',
    body: JSON.stringify(input),
  });

export const updateHttpTool = (teamId: number, toolId: number, patch: Partial<HttpToolInput>) =>
  request<HttpToolDefinition>(`/teams/${teamId}/http-tools/${toolId}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });

export const deleteHttpTool = (teamId: number, toolId: number) =>
  request<void>(`/teams/${teamId}/http-tools/${toolId}`, { method: 'DELETE' });
