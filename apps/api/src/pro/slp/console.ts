import { eq } from 'drizzle-orm';
import { db } from '@repo/db';
import { HttpError, iso } from '#shared/lib';
import { slpConsoleConfig } from './tables';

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

export type ConsoleConfigDto = {
  consoleOrigin: string | null;
  embedEnabled: boolean;
  updatedAt: string | null;
};

export async function readConsoleConfig(teamId: number): Promise<ConsoleConfigDto> {
  const rows = await db
    .select()
    .from(slpConsoleConfig)
    .where(eq(slpConsoleConfig.teamId, teamId))
    .limit(1);
  const row = rows[0];
  if (!row) return { consoleOrigin: null, embedEnabled: true, updatedAt: null };
  return {
    consoleOrigin: row.consoleOrigin,
    embedEnabled: row.embedEnabled,
    updatedAt: iso(row.updatedAt),
  };
}

export async function putConsoleConfig(
  teamId: number,
  input: { consoleOrigin?: string | null; embedEnabled?: boolean },
): Promise<ConsoleConfigDto> {
  const origin = input.consoleOrigin == null ? null : trimTrailingSlash(input.consoleOrigin.trim());
  if (origin) assertConsoleOrigin(origin);
  const rows = await db
    .select()
    .from(slpConsoleConfig)
    .where(eq(slpConsoleConfig.teamId, teamId))
    .limit(1);
  const existing = rows[0];
  const embedEnabled = input.embedEnabled ?? existing?.embedEnabled ?? true;
  const now = new Date();
  if (existing) {
    await db
      .update(slpConsoleConfig)
      .set({ consoleOrigin: origin, embedEnabled, updatedAt: now })
      .where(eq(slpConsoleConfig.teamId, teamId));
  } else {
    await db.insert(slpConsoleConfig).values({ teamId, consoleOrigin: origin, embedEnabled });
  }
  return readConsoleConfig(teamId);
}
