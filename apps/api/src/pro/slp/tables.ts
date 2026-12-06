import {
  bigserial,
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

// The SQL is hand-written in pro-migrations/0009_slp_registry.sql. These objects
// exist only for queries, not for drizzle-kit generation.
export const slpHub = pgTable(
  'slp_hub',
  {
    id: uuid('id').primaryKey(),
    teamId: integer('team_id').notNull(),
    name: text('name').notNull(),
    host: text('host').notNull(),
    os: text('os').notNull(),
    path: text('path'),
    toolkitRemote: text('toolkit_remote'),
    toolkitCommit: text('toolkit_commit'),
    installedByAgent: text('installed_by_agent'),
    installedByProvider: text('installed_by_provider'),
    updatedByAgent: text('updated_by_agent'),
    installedAt: timestamp('installed_at', { withTimezone: true }),
    updatedAtSource: timestamp('updated_at_source', { withTimezone: true }),
    projects: text('projects').array().notNull(),
    ownerKeyId: text('owner_key_id'),
    paseoServerId: text('paseo_server_id'),
    paseoAppBaseUrl: text('paseo_app_base_url'),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('slp_hub_team_seen_idx').on(table.teamId, table.lastSeenAt)],
);

export const slpSession = pgTable('slp_session', {
  hubId: uuid('hub_id').notNull(),
  teamId: integer('team_id').notNull(),
  agentId: text('agent_id').notNull(),
  projectKey: text('project_key'),
  role: text('role'),
  name: text('name'),
  provider: text('provider'),
  model: text('model'),
  thinking: text('thinking'),
  parentAgentId: text('parent_agent_id'),
  taskRef: text('task_ref'),
  reportPath: text('report_path'),
  cwd: text('cwd'),
  statusText: text('status_text'),
  paseoWorkspaceId: text('paseo_workspace_id'),
  state: text('state').notNull().default('unknown'),
  issueId: integer('issue_id'),
  issueLinkLocked: boolean('issue_link_locked').notNull().default(false),
  startedAt: timestamp('started_at', { withTimezone: true }).notNull(),
  lastEventAt: timestamp('last_event_at', { withTimezone: true }).notNull(),
  archivedAt: timestamp('archived_at', { withTimezone: true }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const slpSessionEvent = pgTable(
  'slp_session_event',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    hubId: uuid('hub_id').notNull(),
    agentId: text('agent_id').notNull(),
    kind: text('kind').notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    ts: timestamp('ts', { withTimezone: true }).notNull(),
    dedupKey: text('dedup_key').notNull().unique(),
  },
  (table) => [index('slp_session_event_hub_agent_ts_idx').on(table.hubId, table.agentId, table.ts)],
);

// The SQL is hand-written in pro-migrations/0011_slp_console.sql.
export const slpConsoleConfig = pgTable('slp_console_config', {
  teamId: integer('team_id').primaryKey(),
  consoleOrigin: text('console_origin'),
  passwordSyncEnabled: boolean('password_sync_enabled').notNull().default(false),
  embedEnabled: boolean('embed_enabled').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const slpConsoleProfile = pgTable(
  'slp_console_profile',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    teamId: integer('team_id').notNull(),
    serverId: text('server_id').notNull(),
    label: text('label'),
    profileCiphertext: text('profile_ciphertext').notNull(),
    profileIv: text('profile_iv').notNull(),
    profileAuthTag: text('profile_auth_tag').notNull(),
    trustFingerprint: text('trust_fingerprint').notNull(),
    passwordCiphertext: text('password_ciphertext'),
    passwordIv: text('password_iv'),
    passwordAuthTag: text('password_auth_tag'),
    trustedBy: text('trusted_by'),
    trustedAt: timestamp('trusted_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('slp_console_profile_team_idx').on(table.teamId)],
);

export const slpConsoleBootstrap = pgTable(
  'slp_console_bootstrap',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    teamId: integer('team_id').notNull(),
    userId: text('user_id').notNull(),
    tokenHash: text('token_hash').notNull().unique(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    usedAt: timestamp('used_at', { withTimezone: true }),
    result: jsonb('result').$type<Record<string, unknown>>(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('slp_console_bootstrap_team_idx').on(table.teamId, table.createdAt)],
);
