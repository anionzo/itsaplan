import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { and, asc, eq, gt, inArray, isNull, sql } from 'drizzle-orm';
import { decryptSecret, encryptSecret } from '@repo/crypto';
import { db } from '@repo/db';
import { HttpError, iso } from '#shared/lib';
import { hasPermission, type PermissionResource } from '#shared/permissions';
import { mergePermissions } from '#shared/workspace-roles';
import { getTeamPermissions } from '#modules/members/service';
import { listTeams, runsTeam } from '#modules/teams/service';
import { workspaceGrant } from '#modules/workspaces/service';
import { slpConsoleBootstrap, slpConsoleConfig, slpConsoleProfile } from './tables';
import {
  buildHostProfile,
  computeTrustFingerprint,
  parsePairingLink,
  type PaseoHostProfile,
} from './pairing';

const BOOTSTRAP_TTL_MS = 60_000;
const REGISTRY = 'slp_registry' as PermissionResource;

export type UserConsoleEntryDto = {
  teamId: number;
  teamRef: string;
  teamName: string;
  consoleOrigin: string | null;
  embedEnabled: boolean;
  passwordSyncEnabled: boolean;
  profileCount: number;
  canEdit: boolean;
};

function assertConsoleOrigin(value: string): void {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new HttpError(400, 'consoleOrigin must be an HTTPS origin');
  }
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    (url.pathname !== '/' && url.pathname !== '')
  ) {
    throw new HttpError(
      400,
      'consoleOrigin must be an HTTPS origin without credentials, path, query or fragment',
    );
  }
}

function trimTrailingSlash(value: string): string {
  return value.replace(/\/+$/, '');
}

function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

function fingerprintsMatch(expected: string, actual: string): boolean {
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(actual.trim().toLowerCase(), 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

export type ConsoleConfigDto = {
  consoleOrigin: string | null;
  embedEnabled: boolean;
  passwordSyncEnabled: boolean;
  profileCount: number;
  updatedAt: string | null;
};

export type ConsoleProfileDto = {
  id: string;
  serverId: string;
  label: string | null;
  trustFingerprint: string;
  hasPassword: boolean;
  trustedBy: string | null;
  trustedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type PairingPreviewDto = {
  serverId: string;
  relayEndpoint: string;
  useTls: boolean;
  minimumSecurityMode: 'protected' | null;
  daemonPublicKeyB64: string;
  trustFingerprint: string;
};

export type BootstrapExchangeProfile = {
  profile: PaseoHostProfile;
  trustFingerprint: string;
  password?: string;
};

export type BootstrapExchangeConflict = {
  serverId: string;
  label: string | null;
  expectedFingerprint: string;
  localFingerprint: string;
};

type ProfileRow = typeof slpConsoleProfile.$inferSelect;

function profileDto(row: ProfileRow): ConsoleProfileDto {
  return {
    id: row.id,
    serverId: row.serverId,
    label: row.label,
    trustFingerprint: row.trustFingerprint,
    hasPassword: Boolean(row.passwordCiphertext && row.passwordIv && row.passwordAuthTag),
    trustedBy: row.trustedBy,
    trustedAt: row.trustedAt ? iso(row.trustedAt) : null,
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  };
}

export async function readConsoleConfig(teamId: number): Promise<ConsoleConfigDto> {
  const [[row], [countRow]] = await Promise.all([
    db.select().from(slpConsoleConfig).where(eq(slpConsoleConfig.teamId, teamId)).limit(1),
    db
      .select({ count: sql<number>`count(*)` })
      .from(slpConsoleProfile)
      .where(eq(slpConsoleProfile.teamId, teamId)),
  ]);
  const profileCount = Number(countRow?.count ?? 0);
  if (!row) {
    return {
      consoleOrigin: null,
      embedEnabled: true,
      passwordSyncEnabled: false,
      profileCount,
      updatedAt: null,
    };
  }
  return {
    consoleOrigin: row.consoleOrigin,
    embedEnabled: row.embedEnabled,
    passwordSyncEnabled: row.passwordSyncEnabled,
    profileCount,
    updatedAt: iso(row.updatedAt),
  };
}

export async function putConsoleConfig(
  teamId: number,
  input: {
    consoleOrigin?: string | null;
    embedEnabled?: boolean;
    passwordSyncEnabled?: boolean;
  },
): Promise<ConsoleConfigDto> {
  const [existing] = await db
    .select()
    .from(slpConsoleConfig)
    .where(eq(slpConsoleConfig.teamId, teamId))
    .limit(1);

  let consoleOrigin = existing?.consoleOrigin ?? null;
  if (input.consoleOrigin !== undefined) {
    const trimmed =
      input.consoleOrigin === null ? '' : trimTrailingSlash(input.consoleOrigin.trim());
    if (trimmed) assertConsoleOrigin(trimmed);
    consoleOrigin = trimmed || null;
  }

  const embedEnabled = input.embedEnabled ?? existing?.embedEnabled ?? true;
  const passwordSyncEnabled = input.passwordSyncEnabled ?? existing?.passwordSyncEnabled ?? false;
  const now = new Date();

  await db
    .insert(slpConsoleConfig)
    .values({ teamId, consoleOrigin, embedEnabled, passwordSyncEnabled, updatedAt: now })
    .onConflictDoUpdate({
      target: slpConsoleConfig.teamId,
      set: { consoleOrigin, embedEnabled, passwordSyncEnabled, updatedAt: now },
    });
  return readConsoleConfig(teamId);
}

export async function listUserConsoles(userId: string): Promise<UserConsoleEntryDto[]> {
  const teams = await listTeams(userId);
  if (teams.length === 0) return [];

  const teamIds = teams.map((entry) => entry.id);
  const [configs, counts] = await Promise.all([
    db.select().from(slpConsoleConfig).where(inArray(slpConsoleConfig.teamId, teamIds)),
    db
      .select({ teamId: slpConsoleProfile.teamId, count: sql<number>`count(*)` })
      .from(slpConsoleProfile)
      .where(inArray(slpConsoleProfile.teamId, teamIds))
      .groupBy(slpConsoleProfile.teamId),
  ]);
  const configByTeam = new Map(configs.map((row) => [row.teamId, row]));
  const countByTeam = new Map(counts.map((row) => [row.teamId, Number(row.count)]));

  const permissionsByTeam = await Promise.all(
    teams.map(async (entry) => {
      if (runsTeam(entry.role)) return { entry, canRead: true, canEdit: true };
      const [own, grant] = await Promise.all([
        getTeamPermissions(entry.id, userId),
        workspaceGrant(entry.id, userId),
      ]);
      const perms = mergePermissions(own, grant === 'owner' ? null : grant);
      return {
        entry,
        canRead: hasPermission(perms, REGISTRY, 'read'),
        canEdit: hasPermission(perms, REGISTRY, 'edit'),
      };
    }),
  );

  return permissionsByTeam
    .filter((item) => item.canRead)
    .map(({ entry, canEdit }) => {
      const config = configByTeam.get(entry.id);
      return {
        teamId: entry.id,
        teamRef: entry.ref,
        teamName: entry.name,
        consoleOrigin: config?.consoleOrigin ?? null,
        embedEnabled: config?.embedEnabled ?? true,
        passwordSyncEnabled: config?.passwordSyncEnabled ?? false,
        profileCount: countByTeam.get(entry.id) ?? 0,
        canEdit,
      };
    })
    .sort((a, b) => {
      const aConfigured = a.consoleOrigin ? 0 : 1;
      const bConfigured = b.consoleOrigin ? 0 : 1;
      if (aConfigured !== bConfigured) return aConfigured - bConfigured;
      return a.teamName.localeCompare(b.teamName);
    });
}

export async function listConsoleProfiles(teamId: number): Promise<ConsoleProfileDto[]> {
  const rows = await db
    .select()
    .from(slpConsoleProfile)
    .where(eq(slpConsoleProfile.teamId, teamId))
    .orderBy(asc(slpConsoleProfile.createdAt));
  return rows.map(profileDto);
}

export function previewPairing(pairingLink: string): PairingPreviewDto {
  const parsed = parsePairingLink(pairingLink);
  return {
    serverId: parsed.serverId,
    relayEndpoint: parsed.relayEndpoint,
    useTls: parsed.useTls,
    minimumSecurityMode: parsed.minimumSecurityMode ?? null,
    daemonPublicKeyB64: parsed.daemonPublicKeyB64,
    trustFingerprint: parsed.trustFingerprint,
  };
}

function resolvePasswordFields(
  rawPassword: string | null,
  explicitPassword: string | null | undefined,
  existing: ProfileRow | undefined,
  trustFingerprint: string,
) {
  if (rawPassword && rawPassword.length > 0) {
    const encrypted = encryptSecret(rawPassword);
    return {
      passwordCiphertext: encrypted.ciphertext,
      passwordIv: encrypted.iv,
      passwordAuthTag: encrypted.authTag,
    };
  }
  if (explicitPassword === null || explicitPassword === '') {
    return { passwordCiphertext: null, passwordIv: null, passwordAuthTag: null };
  }
  if (existing && existing.trustFingerprint === trustFingerprint) {
    return {
      passwordCiphertext: existing.passwordCiphertext,
      passwordIv: existing.passwordIv,
      passwordAuthTag: existing.passwordAuthTag,
    };
  }
  return { passwordCiphertext: null, passwordIv: null, passwordAuthTag: null };
}

export async function confirmPairing(
  teamId: number,
  userId: string,
  input: {
    pairingLink: string;
    trustFingerprint: string;
    label?: string | null;
    password?: string | null;
  },
): Promise<ConsoleProfileDto> {
  const parsed = parsePairingLink(input.pairingLink);
  if (!fingerprintsMatch(parsed.trustFingerprint, input.trustFingerprint)) {
    throw new HttpError(400, 'Trust fingerprint confirmation does not match the pairing link');
  }

  const config = await readConsoleConfig(teamId);
  const rawPassword = typeof input.password === 'string' ? input.password : null;
  if (rawPassword && rawPassword.length > 0 && !config.passwordSyncEnabled) {
    throw new HttpError(400, 'Password synchronization is disabled for this team');
  }

  const now = new Date();
  const label = input.label?.trim() || null;

  const [existing] = await db
    .select()
    .from(slpConsoleProfile)
    .where(
      and(eq(slpConsoleProfile.teamId, teamId), eq(slpConsoleProfile.serverId, parsed.serverId)),
    )
    .limit(1);

  const nextLabel = label ?? existing?.label ?? null;
  const profile = buildHostProfile(parsed, nextLabel, now);
  const encryptedProfile = encryptSecret(JSON.stringify(profile));
  const passwordFields = resolvePasswordFields(
    rawPassword,
    input.password,
    existing,
    parsed.trustFingerprint,
  );

  const [saved] = await db
    .insert(slpConsoleProfile)
    .values({
      teamId,
      serverId: parsed.serverId,
      label: nextLabel,
      profileCiphertext: encryptedProfile.ciphertext,
      profileIv: encryptedProfile.iv,
      profileAuthTag: encryptedProfile.authTag,
      trustFingerprint: parsed.trustFingerprint,
      ...passwordFields,
      trustedBy: userId,
      trustedAt: now,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [slpConsoleProfile.teamId, slpConsoleProfile.serverId],
      set: {
        label: nextLabel,
        profileCiphertext: encryptedProfile.ciphertext,
        profileIv: encryptedProfile.iv,
        profileAuthTag: encryptedProfile.authTag,
        trustFingerprint: parsed.trustFingerprint,
        ...passwordFields,
        trustedBy: userId,
        trustedAt: now,
        updatedAt: now,
      },
    })
    .returning();
  return profileDto(saved);
}

export async function updateConsoleProfileLabel(
  teamId: number,
  profileId: string,
  rawLabel: string | null,
): Promise<ConsoleProfileDto> {
  const [existing] = await db
    .select()
    .from(slpConsoleProfile)
    .where(and(eq(slpConsoleProfile.teamId, teamId), eq(slpConsoleProfile.id, profileId)))
    .limit(1);
  if (!existing) throw new HttpError(404, 'Console profile not found');

  const now = new Date();
  const nextLabel = rawLabel?.trim() || null;
  const decryptedProfile = JSON.parse(
    decryptSecret({
      ciphertext: existing.profileCiphertext,
      iv: existing.profileIv,
      authTag: existing.profileAuthTag,
    }),
  ) as PaseoHostProfile;
  decryptedProfile.label = nextLabel ?? existing.serverId;
  decryptedProfile.updatedAt = now.toISOString();
  const encryptedProfile = encryptSecret(JSON.stringify(decryptedProfile));

  const [updated] = await db
    .update(slpConsoleProfile)
    .set({
      label: nextLabel,
      profileCiphertext: encryptedProfile.ciphertext,
      profileIv: encryptedProfile.iv,
      profileAuthTag: encryptedProfile.authTag,
      updatedAt: now,
    })
    .where(and(eq(slpConsoleProfile.teamId, teamId), eq(slpConsoleProfile.id, profileId)))
    .returning();
  return profileDto(updated);
}

export async function deleteConsoleProfile(teamId: number, profileId: string): Promise<void> {
  const deleted = await db
    .delete(slpConsoleProfile)
    .where(and(eq(slpConsoleProfile.teamId, teamId), eq(slpConsoleProfile.id, profileId)))
    .returning({ id: slpConsoleProfile.id });
  if (deleted.length === 0) throw new HttpError(404, 'Console profile not found');
}

export async function createConsoleBootstrapToken(
  teamId: number,
  userId: string,
): Promise<{ token: string; expiresAt: string }> {
  const config = await readConsoleConfig(teamId);
  if (!config.consoleOrigin) {
    throw new HttpError(400, 'Console origin is not configured');
  }
  if (!config.embedEnabled) {
    throw new HttpError(400, 'Console embedding is disabled for this team');
  }

  const token = randomBytes(32).toString('base64url');
  const tokenHash = sha256Hex(token);
  const expiresAt = new Date(Date.now() + BOOTSTRAP_TTL_MS);

  await db.insert(slpConsoleBootstrap).values({
    teamId,
    userId,
    tokenHash,
    expiresAt,
  });

  return { token, expiresAt: iso(expiresAt) };
}

export async function exchangeConsoleBootstrap(input: {
  token: string;
  pins: Array<{ serverId: string; fingerprint: string }>;
}): Promise<{
  profiles: BootstrapExchangeProfile[];
  conflicts: BootstrapExchangeConflict[];
}> {
  const tokenHash = sha256Hex(input.token.trim());
  const now = new Date();
  const [consumed] = await db
    .update(slpConsoleBootstrap)
    .set({ usedAt: now })
    .where(
      and(
        eq(slpConsoleBootstrap.tokenHash, tokenHash),
        isNull(slpConsoleBootstrap.usedAt),
        gt(slpConsoleBootstrap.expiresAt, sql`${now.toISOString()}::timestamptz`),
      ),
    )
    .returning();

  if (!consumed) {
    throw new HttpError(401, 'Bootstrap token is invalid, expired or already used');
  }

  const [config, rows] = await Promise.all([
    readConsoleConfig(consumed.teamId),
    db
      .select()
      .from(slpConsoleProfile)
      .where(eq(slpConsoleProfile.teamId, consumed.teamId))
      .orderBy(asc(slpConsoleProfile.createdAt)),
  ]);

  if (!config.consoleOrigin || !config.embedEnabled) {
    throw new HttpError(403, 'Console embedding is disabled');
  }

  const pinsByServer = new Map<string, Set<string>>();
  for (const pin of input.pins) {
    const serverId = pin.serverId.trim();
    const fp = pin.fingerprint.trim().toLowerCase();
    if (!serverId || !fp) continue;
    const set = pinsByServer.get(serverId) ?? new Set<string>();
    set.add(fp);
    pinsByServer.set(serverId, set);
  }

  const profiles: BootstrapExchangeProfile[] = [];
  const conflicts: BootstrapExchangeConflict[] = [];

  for (const row of rows) {
    const decryptedProfile = JSON.parse(
      decryptSecret({
        ciphertext: row.profileCiphertext,
        iv: row.profileIv,
        authTag: row.profileAuthTag,
      }),
    ) as PaseoHostProfile & { password?: unknown };
    delete decryptedProfile.password;

    const acceptedFingerprints = new Set<string>([row.trustFingerprint]);
    const relayConn = decryptedProfile.connections?.[0];
    if (relayConn?.type === 'relay') {
      acceptedFingerprints.add(
        computeTrustFingerprint({
          serverId: row.serverId,
          daemonPublicKeyB64: relayConn.daemonPublicKeyB64,
          relayEndpoint: relayConn.relayEndpoint,
          useTls: relayConn.useTls,
          minimumSecurityMode:
            relayConn.minimumSecurityMode === 'protected' ? undefined : 'protected',
        }),
      );
    }

    const localPins = pinsByServer.get(row.serverId);
    const matchesOrMissing =
      !localPins ||
      localPins.size === 0 ||
      [...localPins].every((pin) => acceptedFingerprints.has(pin));

    if (!matchesOrMissing) {
      conflicts.push({
        serverId: row.serverId,
        label: row.label,
        expectedFingerprint: row.trustFingerprint,
        localFingerprint:
          [...localPins].find((pin) => !acceptedFingerprints.has(pin)) ?? [...localPins][0] ?? '',
      });
      continue;
    }

    let password: string | undefined;
    if (
      config.passwordSyncEnabled &&
      row.passwordCiphertext &&
      row.passwordIv &&
      row.passwordAuthTag
    ) {
      password = decryptSecret({
        ciphertext: row.passwordCiphertext,
        iv: row.passwordIv,
        authTag: row.passwordAuthTag,
      });
    }

    profiles.push({
      profile: decryptedProfile,
      trustFingerprint: row.trustFingerprint,
      ...(password !== undefined ? { password } : {}),
    });
  }

  await db
    .update(slpConsoleBootstrap)
    .set({
      result: {
        appliedServerIds: profiles.map((entry) => entry.profile.serverId),
        conflictServerIds: conflicts.map((entry) => entry.serverId),
        passwordIncludedCount: profiles.filter((entry) => entry.password !== undefined).length,
      },
    })
    .where(eq(slpConsoleBootstrap.id, consumed.id));

  return { profiles, conflicts };
}
