import { t } from 'elysia';
import { pageQueryFields } from '#shared/pagination';

const shortText = t.String({ maxLength: 2000 });
const longText = t.String({ maxLength: 4000 });
const nullableShort = t.Optional(t.Nullable(shortText));
const nullableLong = t.Optional(t.Nullable(longText));
const nullableIso = t.Optional(t.Nullable(t.String({ maxLength: 64 })));

export const slpHubParams = t.Object({
  teamId: t.Numeric(),
  hubId: t.String({ format: 'uuid' }),
});

export const slpSessionParams = t.Object({
  teamId: t.Numeric(),
  hubId: t.String({ format: 'uuid' }),
  agentId: t.String({ minLength: 1, maxLength: 2000 }),
});

export const upsertSlpHubBody = t.Object({
  hubId: t.String({ format: 'uuid' }),
  name: t.String({ minLength: 1, maxLength: 2000 }),
  host: t.String({ minLength: 1, maxLength: 2000 }),
  os: t.String({ minLength: 1, maxLength: 2000 }),
  path: nullableLong,
  toolkitRemote: nullableShort,
  toolkitCommit: nullableShort,
  installedByAgent: nullableShort,
  installedByProvider: nullableShort,
  updatedByAgent: nullableShort,
  installedAt: nullableIso,
  updatedAt: nullableIso,
  projects: t.Optional(t.Array(t.String({ maxLength: 200 }), { maxItems: 200 })),
  paseoServerId: nullableShort,
  paseoAppBaseUrl: nullableShort,
});

export const patchSlpHubBody = t.Object({
  paseoServerId: t.Optional(t.Nullable(shortText)),
  paseoAppBaseUrl: t.Optional(t.Nullable(shortText)),
  clearOwnerKey: t.Optional(t.Boolean()),
});

export const slpEventBatchBody = t.Object({
  events: t.Array(t.Unknown(), { maxItems: 200 }),
});

export const slpSessionListQuery = t.Object({
  hubId: t.Optional(t.String()),
  project: t.Optional(t.String()),
  role: t.Optional(t.String()),
  state: t.Optional(t.String()),
  issueId: t.Optional(t.Numeric()),
  q: t.Optional(t.String()),
  ...pageQueryFields,
});

export const slpIssueSearchQuery = t.Object({
  q: t.String({ minLength: 1, maxLength: 200 }),
});

export const patchSlpSessionBody = t.Object({
  issueId: t.Optional(t.Nullable(t.Number())),
  issueLinkLocked: t.Optional(t.Boolean()),
});

export const putSlpConsoleBody = t.Object({
  consoleOrigin: t.Optional(t.Nullable(t.String({ maxLength: 2000 }))),
  embedEnabled: t.Optional(t.Boolean()),
  passwordSyncEnabled: t.Optional(t.Boolean()),
});

export const slpConsoleProfileParams = t.Object({
  teamId: t.Numeric(),
  profileId: t.String({ format: 'uuid' }),
});

export const patchSlpConsoleProfileBody = t.Object({
  label: t.Nullable(t.String({ maxLength: 200 })),
});

export const previewSlpPairingBody = t.Object({
  pairingLink: t.String({ minLength: 1, maxLength: 4096 }),
});

export const confirmSlpPairingBody = t.Object({
  pairingLink: t.String({ minLength: 1, maxLength: 4096 }),
  trustFingerprint: t.String({ minLength: 64, maxLength: 64 }),
  label: t.Optional(t.Nullable(t.String({ maxLength: 200 }))),
  password: t.Optional(t.Nullable(t.String({ maxLength: 1000 }))),
});

export const exchangeSlpBootstrapBody = t.Object({
  token: t.String({ minLength: 16, maxLength: 256 }),
  pins: t.Array(
    t.Object({
      serverId: t.String({ minLength: 1, maxLength: 256 }),
      fingerprint: t.String({ minLength: 1, maxLength: 128 }),
    }),
    { maxItems: 100 },
  ),
});
