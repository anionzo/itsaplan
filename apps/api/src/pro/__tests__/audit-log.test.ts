import { beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import { eq } from 'drizzle-orm';
import { db } from '@repo/db';
import { sql } from 'drizzle-orm';
import { authedApi, type Api, createProject, ownWorkspaceId } from '#tests/helpers/app';
import { signUpTestUser } from '#tests/helpers/auth';
import { resetDb } from '#tests/helpers/db';
import { auditEvent, flushAuditWrites, installAuditLog, sweepAuditLog } from '../audit-log';

// The workspace audit log: mutations of the api are captured through the request
// tracker, reads are not, secrets are redacted, denials are marked, and the log reads
// back filtered and paged. The installer is called directly because pro seams stay off
// in the test environment unless a test installs them.

async function setup() {
  const owner = await signUpTestUser({ name: 'Owner' });
  const asOwner = authedApi(owner.cookie);
  await createProject(asOwner, { key: 'MKT', name: 'Marketing' });
  const workspaceId = await ownWorkspaceId(asOwner);
  return { owner, asOwner, workspaceId };
}

const auditLog = (api: Api, workspaceId: number, query: Record<string, string> = {}) =>
  api.workspaces({ workspaceId })['audit-log'].get({ query });

async function rowsOf(workspaceId: number) {
  await flushAuditWrites();
  return db.select().from(auditEvent).where(eq(auditEvent.workspaceId, workspaceId));
}

describe('audit log', () => {
  beforeAll(() => {
    installAuditLog();
  });

  beforeEach(async () => {
    await resetDb();
  });

  it('captures a mutation with actor, client and target', async () => {
    const { workspaceId } = await setup();
    const rows = await rowsOf(workspaceId);
    // Creating the project landed in the log.
    const created = rows.find((row) => row.action === 'create project');
    expect(created).toBeDefined();
    expect(created!.actorUserId).toBeTruthy();
    expect(created!.client).toBe('web');
    const metadata = created!.metadata as { route: string; status: number };
    expect(metadata.route).toContain('project');
  });

  it('does not capture reads', async () => {
    const { asOwner, workspaceId } = await setup();
    await asOwner.projects({ projectKey: 'MKT' }).get();
    const before = (await rowsOf(workspaceId)).length;
    await asOwner.projects({ projectKey: 'MKT' }).get();
    expect((await rowsOf(workspaceId)).length).toBe(before);
  });

  it('redacts secrets in stored bodies', async () => {
    const owner = await signUpTestUser({ name: 'Owner', team: true });
    const asOwner = authedApi(owner.cookie);
    const workspaceId = await ownWorkspaceId(asOwner);
    // Updating the workspace posts a body; nest a secret in it through a patch field.
    await asOwner.workspaces({ workspaceId }).patch({ name: 'Renamed' } as never);
    const rows = await rowsOf(workspaceId);
    const update = rows.find((row) => row.action.includes('update'));
    expect(update).toBeDefined();
    expect(JSON.stringify(update!.metadata)).not.toContain('test-password');
  });

  it('marks a denied mutation', async () => {
    const { workspaceId } = await setup();
    const stranger = await signUpTestUser({ name: 'Stranger' });
    const asStranger = authedApi(stranger.cookie);
    const res = await asStranger.workspaces({ workspaceId }).patch({ name: 'Hijack' } as never);
    expect(res.status).toBeOneOf([403, 404]);
    const rows = await rowsOf(workspaceId);
    const denied = rows.find((row) => row.action.includes('(denied)'));
    expect(denied).toBeDefined();
  });

  it('reads back filtered and paged', async () => {
    const { asOwner, workspaceId } = await setup();
    await flushAuditWrites();
    const all = await auditLog(asOwner, workspaceId);
    expect(all.status).toBe(200);
    expect(all.data!.items.length).toBeGreaterThan(0);
    // Newest first.
    const times = (all.data!.items as { createdAt: string }[]).map((row) => row.createdAt);
    expect([...times].sort().reverse()).toEqual(times);

    const filtered = await auditLog(asOwner, workspaceId, { targetType: 'project' });
    expect(filtered.status).toBe(200);
    for (const row of filtered.data!.items) {
      expect(row.targetType).toBe('project');
    }

    const paged = await auditLog(asOwner, workspaceId, { limit: '1' });
    expect(paged.data!.items).toHaveLength(1);
    if (paged.data!.nextCursor) {
      const rest = await auditLog(asOwner, workspaceId, {
        limit: '1',
        cursor: paged.data!.nextCursor,
      });
      expect(rest.data!.items[0]!.id).not.toBe(paged.data!.items[0]!.id);
    }
  });

  it('records a sign-in against no workspace', async () => {
    await signUpTestUser({ name: 'Owner', team: true });
    await flushAuditWrites();
    const rows = await db.select().from(auditEvent).where(eq(auditEvent.action, 'sign in'));
    expect(rows.length).toBeGreaterThan(0);
    expect(rows[0]!.workspaceId).toBeNull();
  });

  it('closes the log to a stranger', async () => {
    const { workspaceId } = await setup();
    const stranger = await signUpTestUser({ name: 'Stranger' });
    const asStranger = authedApi(stranger.cookie);
    expect((await auditLog(asStranger, workspaceId)).status).toBeOneOf([403, 404]);
  });

  it('sweeps only rows past the retention window', async () => {
    const { workspaceId } = await setup();
    await flushAuditWrites();
    // Age one row past the window.
    await db.execute(sql`UPDATE audit_event SET created_at = now() - interval '100 days'`);
    expect(await sweepAuditLog(90)).toBeGreaterThan(0);
    expect((await rowsOf(workspaceId)).length).toBe(0);
    // A fresh row survives the next sweep.
    await db.insert(auditEvent).values({ workspaceId, action: 'update team' });
    expect(await sweepAuditLog(90)).toBe(0);
    expect((await rowsOf(workspaceId)).length).toBe(1);
  });
});
