import { boolean, pgTable, text, timestamp } from 'drizzle-orm/pg-core';

import { user } from './auth';

// The @better-auth/sso plugin's provider table, written by hand: auth:generate cannot
// read this fork's lazily created auth instance. Shape mirrors the plugin's schema
// definition — one row per registered SAML/OIDC connection.
export const ssoProvider = pgTable('sso_provider', {
  id: text('id').primaryKey(),
  issuer: text('issuer').notNull(),
  oidcConfig: text('oidc_config'),
  samlConfig: text('saml_config'),
  userId: text('user_id')
    .notNull()
    .references(() => user.id, { onDelete: 'cascade' }),
  providerId: text('provider_id').notNull().unique(),
  organizationId: text('organization_id'),
  domain: text('domain').notNull(),
  domainVerified: boolean('domain_verified'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
});
