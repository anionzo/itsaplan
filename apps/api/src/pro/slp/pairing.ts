import { createHash } from 'node:crypto';
import { HttpError } from '#shared/lib';

export type ParsedPairing = {
  serverId: string;
  daemonPublicKeyB64: string;
  relayEndpoint: string;
  useTls: boolean;
  minimumSecurityMode?: 'protected';
  trustFingerprint: string;
};

export type PaseoHostProfile = {
  serverId: string;
  label: string;
  appearance: { color: 'none'; badgeDisplay: null };
  lifecycle: Record<string, never>;
  connections: Array<{
    id: string;
    type: 'relay';
    relayEndpoint: string;
    useTls: boolean;
    daemonPublicKeyB64: string;
    minimumSecurityMode?: 'protected';
  }>;
  preferredConnectionId: string;
  createdAt: string;
  updatedAt: string;
};

const MAX_PAIRING_LINK_CHARS = 4096;
const ENDPOINT_PATTERN = /^(?:[a-zA-Z0-9_][a-zA-Z0-9_.-]*|\[[0-9a-fA-F:.]+\]):[0-9]{1,5}$/;
const EMBEDDED_PASSWORD_PATTERN = /(?:[?&#]|^)password=/i;

export function normalizeRelayEndpoint(raw: string): { endpoint: string; port: number } {
  const trimmed = raw.trim();
  if (!ENDPOINT_PATTERN.test(trimmed)) {
    throw new HttpError(400, 'Invalid relay endpoint');
  }
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(`http://${trimmed}`);
  } catch {
    throw new HttpError(400, 'Invalid relay endpoint');
  }
  const port = Number(parsedUrl.port);
  if (!parsedUrl.hostname || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new HttpError(400, 'Invalid relay endpoint port');
  }
  return {
    endpoint: `${parsedUrl.hostname.toLowerCase()}:${port}`,
    port,
  };
}

export function computeTrustFingerprint(pin: {
  serverId: string;
  daemonPublicKeyB64: string;
  relayEndpoint: string;
  useTls: boolean;
  minimumSecurityMode?: 'protected';
}): string {
  const canonical = `${pin.serverId}|${pin.daemonPublicKeyB64}|${pin.relayEndpoint}|${pin.useTls}|${pin.minimumSecurityMode ?? ''}`;
  return createHash('sha256').update(canonical, 'utf8').digest('hex');
}

function decodeBase64UrlUtf8(encoded: string): string {
  const normalized = encoded.replace(/-/g, '+').replace(/_/g, '/');
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(normalized)) {
    throw new HttpError(400, 'Invalid pairing offer encoding');
  }
  const padded = normalized.padEnd(normalized.length + ((4 - (normalized.length % 4)) % 4), '=');
  const bytes = Buffer.from(padded, 'base64');
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new HttpError(400, 'Pairing offer is not valid UTF-8');
  }
}

function assertPasswordFreeObject(record: Record<string, unknown>): void {
  const hasPassword = Object.keys(record).some(
    (key) => key.toLowerCase() === 'password' && record[key] !== undefined && record[key] !== null,
  );
  if (hasPassword) {
    throw new HttpError(
      400,
      'Pairing links containing a password are not accepted; enter the daemon password separately',
    );
  }
}

function validateBase64Key(raw: unknown): string {
  if (typeof raw !== 'string') throw new HttpError(400, 'Invalid daemonPublicKeyB64');
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 512 || !/^[A-Za-z0-9+/=_-]+$/.test(trimmed)) {
    throw new HttpError(400, 'Invalid daemonPublicKeyB64');
  }
  return trimmed;
}

function parseOfferLink(encoded: string): ParsedPairing {
  let payload: unknown;
  try {
    payload = JSON.parse(decodeBase64UrlUtf8(encoded));
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(400, 'Invalid pairing offer JSON');
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new HttpError(400, 'Invalid pairing offer payload');
  }
  const record = payload as Record<string, unknown>;
  assertPasswordFreeObject(record);
  if (record.v !== 2) {
    throw new HttpError(400, 'Unsupported pairing offer version');
  }
  const serverId = typeof record.serverId === 'string' ? record.serverId.trim() : '';
  if (!serverId || serverId.length > 256) {
    throw new HttpError(400, 'Invalid pairing offer serverId');
  }
  const daemonPublicKeyB64 = validateBase64Key(record.daemonPublicKeyB64);
  const relay = record.relay;
  if (!relay || typeof relay !== 'object' || Array.isArray(relay)) {
    throw new HttpError(400, 'Invalid pairing offer relay');
  }
  const relayRecord = relay as Record<string, unknown>;
  assertPasswordFreeObject(relayRecord);
  if (typeof relayRecord.endpoint !== 'string') {
    throw new HttpError(400, 'Invalid pairing offer relay endpoint');
  }
  if (relayRecord.useTls !== undefined && typeof relayRecord.useTls !== 'boolean') {
    throw new HttpError(400, 'Invalid pairing offer relay useTls');
  }
  if (record.minimumSecurityMode !== undefined && record.minimumSecurityMode !== 'protected') {
    throw new HttpError(400, 'Invalid pairing offer minimumSecurityMode');
  }

  const normalized = normalizeRelayEndpoint(relayRecord.endpoint);
  const useTls = relayRecord.useTls ?? normalized.port === 443;
  const minimumSecurityMode = record.minimumSecurityMode;
  const trustFingerprint = computeTrustFingerprint({
    serverId,
    daemonPublicKeyB64,
    relayEndpoint: normalized.endpoint,
    useTls,
    minimumSecurityMode,
  });

  return {
    serverId,
    daemonPublicKeyB64,
    relayEndpoint: normalized.endpoint,
    useTls,
    ...(minimumSecurityMode ? { minimumSecurityMode } : {}),
    trustFingerprint,
  };
}

function parseConnectLink(raw: string): ParsedPairing {
  let uriText = raw;
  const connectIdx = raw.indexOf('#connect=');
  if (connectIdx >= 0) {
    try {
      uriText = decodeURIComponent(raw.slice(connectIdx + '#connect='.length).trim());
    } catch {
      throw new HttpError(400, 'Invalid relay connection encoding');
    }
  }
  let url: URL;
  try {
    url = new URL(uriText);
  } catch {
    throw new HttpError(400, 'Invalid relay connection URI');
  }
  if (url.protocol !== 'relay:' || !url.hostname || !url.port || url.username || url.password) {
    throw new HttpError(400, 'Invalid relay connection URI');
  }
  const hasPasswordParam = [...url.searchParams.keys()].some(
    (key) => key.toLowerCase() === 'password',
  );
  if (hasPasswordParam) {
    throw new HttpError(
      400,
      'Pairing links containing a password are not accepted; enter the daemon password separately',
    );
  }
  let serverId: string;
  try {
    serverId = decodeURIComponent(url.pathname.slice(1)).trim();
  } catch {
    throw new HttpError(400, 'Invalid relay serverId');
  }
  if (!serverId || serverId.length > 256 || serverId.includes('/')) {
    throw new HttpError(400, 'Relay connection URI requires a valid serverId');
  }
  const daemonPublicKeyB64 = validateBase64Key(url.searchParams.get('key'));
  const security = url.searchParams.get('security');
  if (security !== null && security !== 'protected') {
    throw new HttpError(400, 'Relay connection URI has an unsupported security mode');
  }
  const normalized = normalizeRelayEndpoint(url.host);
  const useTls = url.searchParams.get('ssl') === 'true';
  const minimumSecurityMode = security === 'protected' ? 'protected' : undefined;
  const trustFingerprint = computeTrustFingerprint({
    serverId,
    daemonPublicKeyB64,
    relayEndpoint: normalized.endpoint,
    useTls,
    minimumSecurityMode,
  });

  return {
    serverId,
    daemonPublicKeyB64,
    relayEndpoint: normalized.endpoint,
    useTls,
    ...(minimumSecurityMode ? { minimumSecurityMode } : {}),
    trustFingerprint,
  };
}

export function parsePairingLink(raw: string): ParsedPairing {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_PAIRING_LINK_CHARS) {
    throw new HttpError(400, 'Pairing link is empty or too long');
  }
  if (EMBEDDED_PASSWORD_PATTERN.test(trimmed)) {
    throw new HttpError(
      400,
      'Pairing links containing a password are not accepted; enter the daemon password separately',
    );
  }
  const offerIdx = trimmed.indexOf('#offer=');
  if (offerIdx >= 0) {
    const encoded = trimmed.slice(offerIdx + '#offer='.length).trim();
    if (!encoded) throw new HttpError(400, 'Pairing offer payload is empty');
    return parseOfferLink(encoded);
  }
  if (trimmed.startsWith('relay://') || trimmed.includes('#connect=')) {
    return parseConnectLink(trimmed);
  }
  throw new HttpError(400, 'Pairing link must contain an #offer= or #connect= relay payload');
}

export function buildHostProfile(
  parsed: ParsedPairing,
  label?: string | null,
  now: Date = new Date(),
): PaseoHostProfile {
  const isoNow = now.toISOString();
  const connectionId = parsed.useTls
    ? `relay:wss:${parsed.relayEndpoint}`
    : `relay:${parsed.relayEndpoint}`;
  return {
    serverId: parsed.serverId,
    label: label?.trim() || parsed.serverId,
    appearance: { color: 'none', badgeDisplay: null },
    lifecycle: {},
    connections: [
      {
        id: connectionId,
        type: 'relay',
        relayEndpoint: parsed.relayEndpoint,
        useTls: parsed.useTls,
        daemonPublicKeyB64: parsed.daemonPublicKeyB64,
        ...(parsed.minimumSecurityMode ? { minimumSecurityMode: parsed.minimumSecurityMode } : {}),
      },
    ],
    preferredConnectionId: connectionId,
    createdAt: isoNow,
    updatedAt: isoNow,
  };
}
