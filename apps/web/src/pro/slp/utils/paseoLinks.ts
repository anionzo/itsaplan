import type { SlpHub } from '@/lib/api/endpoints/slp';

const DEFAULT_PASEO_APP = 'https://app.paseo.sh';

export function paseoAppBase(hub: SlpHub): string {
  return (hub.paseoAppBaseUrl ?? DEFAULT_PASEO_APP).replace(/\/+$/, '');
}

export function paseoAgentUrl(hub: SlpHub, agentId: string): string | null {
  if (!hub.paseoServerId) return null;
  return `${paseoAppBase(hub)}/h/${encodeURIComponent(hub.paseoServerId)}/agent/${encodeURIComponent(agentId)}`;
}
