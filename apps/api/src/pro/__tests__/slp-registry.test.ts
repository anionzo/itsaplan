import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { createHash } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { auth } from '@repo/auth';
import { db } from '@repo/db';
import { apiKeyApi, app, authedApi, createProject, type Api } from '#tests/helpers/app';
import { signUpTestUser } from '#tests/helpers/auth';
import { resetDb } from '#tests/helpers/db';
import { teamOf } from '#tests/helpers/agents';
import { addProjectMember } from '#tests/helpers/members';
import { createRole } from '#tests/helpers/roles';
import { setPermissionExtensions } from '#shared/permissions';
import { computeTrustFingerprint } from '../slp/pairing';
import { slpConsoleBootstrap, slpConsoleProfile } from '../slp/tables';
import { auditEvent, flushAuditWrites, installAuditLog } from '../audit-log';

installAuditLog();

const EXTENSION = [
  { resource: 'slp_registry', from: 'ai_agents', actions: ['read', 'edit'] },
] as const;

async function setup() {
  const owner = await signUpTestUser({ name: 'Owner' });
  const asOwner = authedApi(owner.cookie);
  await createProject(asOwner, { key: 'MKT', name: 'Marketing' });
  const teamId = await teamOf(asOwner, 'MKT');
  const view = await asOwner.projects({ projectKey: 'MKT' }).get();
  const columnId = view.data!.columns[0].id;
  const issue = (
    await asOwner.projects({ projectKey: 'MKT' }).issues.post({ columnId, title: 'Task' })
  ).data!;
  const firstKey = await auth.api.createApiKey({
    body: { userId: owner.userId, name: 'machine-a' },
  });
  const secondKey = await auth.api.createApiKey({
    body: { userId: owner.userId, name: 'machine-b' },
  });
  return {
    owner,
    asOwner,
    teamId,
    issue,
    firstKey,
    secondKey,
    asFirstKey: apiKeyApi(firstKey.key),
    asSecondKey: apiKeyApi(secondKey.key),
  };
}

function hubs(api: Api, teamId: number) {
  return api.teams({ teamId }).slp.hubs;
}

function hubBody(hubId: string) {
  return {
    hubId,
    name: 'Workstation',
    host: 'workstation.local',
    os: 'linux',
    path: '/srv/slp',
    projects: ['itsaplan'],
  };
}

async function upsertHub(api: Api, teamId: number, hubId: string) {
  return hubs(api, teamId)({ hubId }).put(hubBody(hubId));
}

function postEvents(api: Api, teamId: number, hubId: string, events: unknown[]) {
  return hubs(api, teamId)({ hubId }).events.post({ events });
}

describe('SLP registry', () => {
  beforeEach(async () => {
    setPermissionExtensions([...EXTENSION]);
    await resetDb();
  });

  afterEach(() => setPermissionExtensions());

  it('upserts a hub and binds machine writes to the first API key', async () => {
    const { asOwner, asFirstKey, asSecondKey, teamId } = await setup();
    const hubId = crypto.randomUUID();

    const created = await upsertHub(asFirstKey, teamId, hubId);
    expect(created.status).toBe(200);
    expect(created.data).toMatchObject({
      id: hubId,
      teamId,
      name: 'Workstation',
      projects: ['itsaplan'],
    });
    expect(created.data!.ownerKeyId).toBeString();

    expect((await upsertHub(asFirstKey, teamId, hubId)).status).toBe(200);
    expect((await upsertHub(asSecondKey, teamId, hubId)).status).toBe(403);

    const cleared = await hubs(asOwner, teamId)({ hubId }).patch({ clearOwnerKey: true });
    expect(cleared.status).toBe(200);
    expect(cleared.data!.ownerKeyId).toBeNull();
    expect((await upsertHub(asSecondKey, teamId, hubId)).status).toBe(200);

    const listed = await hubs(asOwner, teamId).get();
    expect(listed.status).toBe(200);
    expect(listed.data).toHaveLength(1);
  });

  it('validates batch lines independently, deduplicates canonically and projects sessions', async () => {
    const { asFirstKey, teamId, issue } = await setup();
    const hubId = crypto.randomUUID();
    expect((await upsertHub(asFirstKey, teamId, hubId)).status).toBe(200);

    const created = {
      ts: '2026-03-01T10:00:00.000Z',
      event: 'created',
      agentId: 'supervisor-1',
      name: 'Supervisor',
      role: 'supervisor',
      project: 'itsaplan',
      task: 'Supervise MKT work',
      issueKey: issue.identifier,
    };
    const status = {
      ts: '2026-03-01T10:05:00.000Z',
      event: 'status',
      agentId: 'supervisor-1',
      status: 'running tests',
    };
    const duplicate = { ...created };
    const batch = await hubs(
      asFirstKey,
      teamId,
    )({ hubId }).events.post({
      events: [created, status, duplicate, { ts: 'bad', event: 'created', agentId: 'bad' }],
    });

    expect(batch.status).toBe(200);
    expect(batch.data).toMatchObject({ accepted: 2, duplicates: 1 });
    expect(batch.data!.rejected).toHaveLength(1);
    expect(batch.data!.rejected[0].index).toBe(3);

    const sessions = await asFirstKey.teams({ teamId }).slp.sessions.get({ query: {} });
    expect(sessions.status).toBe(200);
    expect(sessions.data!.items).toHaveLength(1);
    expect(sessions.data!.items[0]).toMatchObject({
      agentId: 'supervisor-1',
      name: 'Supervisor',
      role: 'supervisor',
      projectKey: 'itsaplan',
      state: 'running',
      issueId: issue.id,
      issueKey: issue.identifier,
      host: 'workstation.local',
    });

    const prefix = await asFirstKey.teams({ teamId }).slp.sessions.get({ query: { q: 'supervi' } });
    expect(prefix.data!.items.map((row: { agentId: string }) => row.agentId)).toEqual([
      'supervisor-1',
    ]);
    const task = await asFirstKey.teams({ teamId }).slp.sessions.get({ query: { q: 'MKT work' } });
    expect(task.data!.items).toHaveLength(1);
  });

  it('keeps newer projection state while older events fill null metadata and move startedAt', async () => {
    const { asFirstKey, teamId } = await setup();
    const hubId = crypto.randomUUID();
    expect((await upsertHub(asFirstKey, teamId, hubId)).status).toBe(200);

    await hubs(
      asFirstKey,
      teamId,
    )({ hubId }).events.post({
      events: [
        {
          ts: '2026-03-01T10:10:00.000Z',
          event: 'status',
          agentId: 'agent-1',
          status: 'working',
        },
      ],
    });
    await hubs(
      asFirstKey,
      teamId,
    )({ hubId }).events.post({
      events: [
        {
          ts: '2026-03-01T10:00:00.000Z',
          event: 'created',
          agentId: 'agent-1',
          name: 'Older name',
          project: 'itsaplan',
          status: 'closed',
        },
      ],
    });

    const sessions = await asFirstKey.teams({ teamId }).slp.sessions.get({ query: {} });
    const row = sessions.data!.items[0];
    expect(row).toMatchObject({
      name: 'Older name',
      projectKey: 'itsaplan',
      state: 'running',
      statusText: 'working',
    });
    expect(new Date(row.startedAt).toISOString()).toBe('2026-03-01T10:00:00.000Z');
    expect(new Date(row.lastEventAt).toISOString()).toBe('2026-03-01T10:10:00.000Z');
  });

  it('builds a session tree and lets a browser session lock a manual issue correction', async () => {
    const { asOwner, asFirstKey, teamId, issue } = await setup();
    const hubId = crypto.randomUUID();
    expect((await upsertHub(asFirstKey, teamId, hubId)).status).toBe(200);

    const batch = await hubs(
      asFirstKey,
      teamId,
    )({ hubId }).events.post({
      events: [
        { ts: '2026-03-01T10:00:00.000Z', event: 'created', agentId: 'root', role: 'supervisor' },
        {
          ts: '2026-03-01T10:01:00.000Z',
          event: 'created',
          agentId: 'child',
          parentId: 'root',
          role: 'peer',
        },
        {
          ts: '2026-03-01T10:02:00.000Z',
          event: 'created',
          agentId: 'second-child',
          parentId: 'root',
          role: 'peer',
        },
        {
          ts: '2026-03-01T10:03:00.000Z',
          event: 'created',
          agentId: 'grandchild',
          parentId: 'child',
          role: 'peer',
        },
      ],
    });
    expect(batch.data).toMatchObject({ accepted: 4, duplicates: 0 });

    const tree = await hubs(asFirstKey, teamId)({ hubId }).sessions({ agentId: 'root' }).tree.get();
    expect(tree.status).toBe(200);
    expect(tree.data!.session.agentId).toBe('root');
    expect(tree.data!.descendants.map((row: { agentId: string }) => row.agentId)).toEqual([
      'child',
      'second-child',
      'grandchild',
    ]);

    const patched = await hubs(asOwner, teamId)({ hubId }).sessions({ agentId: 'child' }).patch({
      issueId: issue.id,
    });
    expect(patched.status).toBe(200);
    expect(patched.data).toMatchObject({ issueId: issue.id, issueLinkLocked: true });

    await hubs(
      asFirstKey,
      teamId,
    )({ hubId }).events.post({
      events: [
        {
          ts: '2026-03-01T10:02:00.000Z',
          event: 'status',
          agentId: 'child',
          status: 'running',
          issueKey: 'MKT-999',
        },
      ],
    });
    const sessions = await asFirstKey
      .teams({ teamId })
      .slp.sessions.get({ query: { issueId: issue.id } });
    expect(sessions.data!.items.map((row: { agentId: string }) => row.agentId)).toEqual(['child']);
  });

  it('computes the slpRegistry revision scope for permitted readers only', async () => {
    const { asOwner, asFirstKey, teamId, issue } = await setup();
    const hubId = crypto.randomUUID();
    const scope = `slpRegistry:${teamId}`;
    const read = () => asOwner.sync.rev.get({ query: { scopes: scope } });

    const before = await read();
    expect(before.status).toBe(200);
    expect(before.data!.revs[scope]).toBe('0');

    expect((await upsertHub(asFirstKey, teamId, hubId)).status).toBe(200);
    const afterHub = await read();
    expect(afterHub.data!.revs[scope]).not.toBe('0');

    await postEvents(asFirstKey, teamId, hubId, [
      {
        ts: '2026-03-01T10:00:00.000Z',
        event: 'created',
        agentId: 'agent-1',
        issueKey: issue.identifier,
      },
    ]);
    const afterEvent = await read();
    expect(afterEvent.data!.revs[scope]).not.toBe(afterHub.data!.revs[scope]);

    const patched = await hubs(asOwner, teamId)({ hubId }).sessions({ agentId: 'agent-1' }).patch({
      issueId: null,
    });
    expect(patched.status).toBe(200);
    const afterPatch = await read();
    expect(afterPatch.data!.revs[scope]).not.toBe(afterEvent.data!.revs[scope]);

    const outsider = await signUpTestUser({ name: 'Outsider' });
    const outside = await authedApi(outsider.cookie).sync.rev.get({ query: { scopes: scope } });
    expect(outside.status).toBe(200);
    expect(outside.data!.revs[scope]).toBe('0');
  });

  it('exposes slp_registry in the catalog and enforces role-based read and edit', async () => {
    const { asOwner, teamId, issue } = await setup();
    const catalog = await asOwner['permission-catalog'].get();
    expect(catalog.status).toBe(200);
    expect(catalog.data!.resources).toContainEqual({
      key: 'slp_registry',
      actions: ['read', 'edit'],
      from: 'ai_agents',
    });

    const writerRole = await createRole(asOwner, 'MKT', {
      name: 'SLP writer',
      permissions: { slp_registry: { read: true, edit: true } },
    });
    expect(writerRole.status).toBe(201);
    const asWriter = await addProjectMember(asOwner, 'MKT', writerRole.data!.id);
    const writerMe = await asWriter.me.get();
    const writerKey = await auth.api.createApiKey({
      body: {
        userId: writerMe.data!.authenticated ? writerMe.data!.user.id : '',
        name: 'writer-machine',
      },
    });
    const asWriterKey = apiKeyApi(writerKey.key);
    const hubId = crypto.randomUUID();

    expect((await hubs(asWriter, teamId).get()).status).toBe(200);
    expect((await upsertHub(asWriterKey, teamId, hubId)).status).toBe(200);
    const issueOptions = await asWriter
      .teams({ teamId })
      .slp['issue-options'].get({ query: { q: 'Task' } });
    expect(issueOptions.status).toBe(200);
    expect(issueOptions.data).toContainEqual(
      expect.objectContaining({ identifier: `MKT-${issue.sequenceNumber}` }),
    );
    const wildcard = await asWriter
      .teams({ teamId })
      .slp['issue-options'].get({ query: { q: '%' } });
    expect(wildcard.status).toBe(200);
    expect(wildcard.data).toEqual([]);
    expect(
      (await asWriterKey.teams({ teamId }).slp['issue-options'].get({ query: { q: 'Task' } }))
        .status,
    ).toBe(403);

    const readerRole = await createRole(asOwner, 'MKT', {
      name: 'SLP reader',
      permissions: { slp_registry: { read: true } },
    });
    expect(readerRole.status).toBe(201);
    const asReader = await addProjectMember(asOwner, 'MKT', readerRole.data!.id);
    expect((await hubs(asReader, teamId).get()).status).toBe(200);
    expect((await upsertHub(asReader, teamId, crypto.randomUUID())).status).toBe(403);
    expect(
      (await asReader.teams({ teamId }).slp['issue-options'].get({ query: { q: 'Task' } })).status,
    ).toBe(403);
  });

  it('rejects an event batch over 1 MiB even without content-length', async () => {
    const { firstKey, asFirstKey, teamId } = await setup();
    const hubId = crypto.randomUUID();
    expect((await upsertHub(asFirstKey, teamId, hubId)).status).toBe(200);

    const body = JSON.stringify({
      events: [
        {
          ts: '2026-03-01T10:00:00.000Z',
          event: 'status',
          agentId: 'supervisor-1',
          status: 'x'.repeat(1024 * 1024),
        },
      ],
    });
    const response = await app.handle(
      new Request(`http://localhost/teams/${teamId}/slp/hubs/${hubId}/events`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-api-key': firstKey.key },
        body,
      }),
    );
    expect(response.status).toBe(400);
  });

  it('rejects hub id mismatches, unknown hubs and malformed batches', async () => {
    const { asFirstKey, teamId } = await setup();
    const hubId = crypto.randomUUID();
    expect((await upsertHub(asFirstKey, teamId, hubId)).status).toBe(200);

    const mismatch = await hubs(
      asFirstKey,
      teamId,
    )({ hubId }).put({ ...hubBody(hubId), hubId: crypto.randomUUID() });
    expect(mismatch.status).toBe(400);
    const other = await signUpTestUser({ name: 'Other' });
    const asOther = authedApi(other.cookie);
    await createProject(asOther, { key: 'OPS', name: 'Operations' });
    const otherTeamId = await teamOf(asOther, 'OPS');
    const foreign = await upsertHub(asOther, otherTeamId, hubId);
    expect(foreign.status).toBe(404);
    const unknown = await postEvents(asFirstKey, teamId, crypto.randomUUID(), [
      { ts: '2026-03-01T10:00:00.000Z', event: 'created', agentId: 'a' },
    ]);
    expect(unknown.status).toBe(404);
    const invalidKind = await postEvents(asFirstKey, teamId, hubId, [
      { ts: '2026-03-01T10:00:00.000Z', event: 'updated', agentId: 'a' },
    ]);
    expect(invalidKind.status).toBe(200);
    expect(invalidKind.data).toMatchObject({ accepted: 0, duplicates: 0 });
    expect(invalidKind.data!.rejected).toHaveLength(1);
  });
  it('reads and writes the console configuration with browser-only writes', async () => {
    const { asOwner, asFirstKey, teamId } = await setup();

    const empty = await asOwner.teams({ teamId }).slp.console.get();
    expect(empty.status).toBe(200);
    expect(empty.data).toMatchObject({ consoleOrigin: null, embedEnabled: true });

    const saved = await asOwner
      .teams({ teamId })
      .slp.console.put({ consoleOrigin: 'https://paseo.example.com', embedEnabled: false });
    expect(saved.status).toBe(200);
    expect(saved.data).toMatchObject({
      consoleOrigin: 'https://paseo.example.com',
      embedEnabled: false,
    });
    expect(saved.data!.updatedAt).toBeTruthy();

    const reread = await asOwner.teams({ teamId }).slp.console.get();
    expect(reread.data!.consoleOrigin).toBe('https://paseo.example.com');

    const cleared = await asOwner.teams({ teamId }).slp.console.put({ consoleOrigin: null });
    expect(cleared.status).toBe(200);
    expect(cleared.data!.consoleOrigin).toBeNull();

    const machineRead = await asFirstKey.teams({ teamId }).slp.console.get();
    expect(machineRead.status).toBe(200);
    const machineWrite = await asFirstKey
      .teams({ teamId })
      .slp.console.put({ consoleOrigin: 'https://evil.example.com' });
    expect(machineWrite.status).toBe(403);
  });

  it('rejects console origins that are not bare HTTPS origins', async () => {
    const { asOwner, teamId } = await setup();

    for (const bad of [
      'http://paseo.example.com',
      'https://user:pw@paseo.example.com',
      'https://paseo.example.com/console',
      'https://paseo.example.com/?x=1',
      'https://paseo.example.com/#frag',
      'not a url',
    ]) {
      const res = await asOwner.teams({ teamId }).slp.console.put({ consoleOrigin: bad });
      expect(res.status).toBe(400);
    }

    const good = await asOwner
      .teams({ teamId })
      .slp.console.put({ consoleOrigin: 'https://paseo.example.com/' });
    expect(good.status).toBe(200);
    expect(good.data!.consoleOrigin).toBe('https://paseo.example.com');

    const toggled = await asOwner
      .teams({ teamId })
      .slp.console.put({ embedEnabled: false, passwordSyncEnabled: true });
    expect(toggled.status).toBe(200);
    expect(toggled.data).toMatchObject({
      consoleOrigin: 'https://paseo.example.com',
      embedEnabled: false,
      passwordSyncEnabled: true,
    });
  });

  it('ignores paseoAppBaseUrl on machine key PUT while allowing browser PATCH', async () => {
    const { asOwner, asFirstKey, teamId } = await setup();
    const hubId = crypto.randomUUID();

    const machinePut = await hubs(
      asFirstKey,
      teamId,
    )({ hubId }).put({
      ...hubBody(hubId),
      paseoAppBaseUrl: 'https://phish.example.com',
    });
    expect(machinePut.status).toBe(200);
    expect(machinePut.data!.paseoAppBaseUrl).toBeNull();

    const adminPatch = await hubs(
      asOwner,
      teamId,
    )({ hubId }).patch({
      paseoAppBaseUrl: 'https://paseo.example.com/',
    });
    expect(adminPatch.status).toBe(200);
    expect(adminPatch.data!.paseoAppBaseUrl).toBe('https://paseo.example.com');

    const secondPut = await hubs(
      asFirstKey,
      teamId,
    )({ hubId }).put({
      ...hubBody(hubId),
      paseoAppBaseUrl: 'https://override.example.com',
    });
    expect(secondPut.status).toBe(200);
    expect(secondPut.data!.paseoAppBaseUrl).toBe('https://paseo.example.com');
  });

  it('previews, confirms, bootstraps once, handles trust conflicts, and redacts audit logs', async () => {
    const { asOwner, asFirstKey, teamId } = await setup();
    const readerRole = await createRole(asOwner, 'MKT', {
      name: 'SLP viewer',
      permissions: { slp_registry: { read: true } },
    });
    const asReader = await addProjectMember(asOwner, 'MKT', readerRole.data!.id);

    await asOwner.teams({ teamId }).slp.console.put({
      consoleOrigin: 'https://paseo.example.com',
      embedEnabled: true,
      passwordSyncEnabled: false,
    });
    expect((await asOwner.teams({ teamId }).slp.console.get()).data!.profileCount).toBe(0);

    const offerPayload = {
      v: 2,
      serverId: 'daemon-server-1',
      daemonPublicKeyB64: 'DaemonPubKey123==',
      relay: { endpoint: 'relay.paseo.sh:443', useTls: true },
      minimumSecurityMode: 'protected',
    };
    const pairingLink = `https://paseo.example.com/#offer=${Buffer.from(
      JSON.stringify(offerPayload),
    ).toString('base64url')}`;

    const preview = await asOwner
      .teams({ teamId })
      .slp.console.pairing.preview.post({ pairingLink });
    expect(preview.status).toBe(200);
    expect(preview.data).toMatchObject({
      serverId: 'daemon-server-1',
      relayEndpoint: 'relay.paseo.sh:443',
      useTls: true,
      minimumSecurityMode: 'protected',
    });
    expect((await asOwner.teams({ teamId }).slp.console.profiles.get()).data).toEqual([]);

    const mismatch = await asOwner.teams({ teamId }).slp.console.pairing.confirm.post({
      pairingLink,
      trustFingerprint: '0'.repeat(64),
    });
    expect(mismatch.status).toBe(400);

    const embeddedPassword = await asOwner.teams({ teamId }).slp.console.pairing.preview.post({
      pairingLink: `${pairingLink}&password=leak`,
    });
    expect(embeddedPassword.status).toBe(400);

    const disabledPassword = await asOwner.teams({ teamId }).slp.console.pairing.confirm.post({
      pairingLink,
      trustFingerprint: preview.data!.trustFingerprint,
      password: 'daemon-secret-pw',
    });
    expect(disabledPassword.status).toBe(400);

    await asOwner.teams({ teamId }).slp.console.put({ passwordSyncEnabled: true });

    const saved = await asOwner.teams({ teamId }).slp.console.pairing.confirm.post({
      pairingLink,
      trustFingerprint: preview.data!.trustFingerprint,
      label: 'Primary Mac',
      password: 'daemon-secret-pw',
    });
    expect(saved.status).toBe(200);
    expect(saved.data).toMatchObject({
      serverId: 'daemon-server-1',
      label: 'Primary Mac',
      trustFingerprint: preview.data!.trustFingerprint,
      hasPassword: true,
    });
    expect(JSON.stringify(saved.data)).not.toContain('daemon-secret-pw');
    expect(JSON.stringify(saved.data)).not.toContain('DaemonPubKey123==');
    expect((await asOwner.teams({ teamId }).slp.console.get()).data!.profileCount).toBe(1);

    const [storedRow] = await db
      .select()
      .from(slpConsoleProfile)
      .where(eq(slpConsoleProfile.id, saved.data!.id));
    expect(storedRow.profileCiphertext).not.toContain('DaemonPubKey123==');
    expect(storedRow.passwordCiphertext).toBeTruthy();
    expect(storedRow.passwordCiphertext).not.toContain('daemon-secret-pw');

    expect((await asReader.teams({ teamId }).slp.console.bootstrap.post()).status).toBe(403);
    expect((await asFirstKey.teams({ teamId }).slp.console.bootstrap.post()).status).toBe(403);
    expect((await asFirstKey.teams({ teamId }).slp.console.profiles.get()).status).toBe(403);

    const tokenRes = await asOwner.teams({ teamId }).slp.console.bootstrap.post();
    expect(tokenRes.status).toBe(200);
    expect(new Headers(tokenRes.headers).get('cache-control')).toBe('no-store');
    const plainToken = tokenRes.data!.token as string;
    const expectedHash = createHash('sha256').update(plainToken, 'utf8').digest('hex');

    const [bootstrapRow] = await db
      .select()
      .from(slpConsoleBootstrap)
      .where(eq(slpConsoleBootstrap.tokenHash, expectedHash));
    expect(bootstrapRow).toBeTruthy();
    expect(bootstrapRow.usedAt).toBeNull();

    const conflictExchange = await app.handle(
      new Request('http://localhost/slp-console/bootstrap/exchange', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          token: plainToken,
          pins: [{ serverId: 'daemon-server-1', fingerprint: 'f'.repeat(64) }],
        }),
      }),
    );
    expect(conflictExchange.status).toBe(200);
    expect(conflictExchange.headers.get('cache-control')).toBe('no-store');
    const conflictBody = (await conflictExchange.json()) as {
      profiles: unknown[];
      conflicts: Array<{ serverId: string }>;
    };
    expect(conflictBody.profiles).toEqual([]);
    expect(conflictBody.conflicts).toHaveLength(1);
    expect(conflictBody.conflicts[0].serverId).toBe('daemon-server-1');

    const replay = await app.handle(
      new Request('http://localhost/slp-console/bootstrap/exchange', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token: plainToken, pins: [] }),
      }),
    );
    expect(replay.status).toBe(401);

    const secondToken = (await asOwner.teams({ teamId }).slp.console.bootstrap.post()).data!
      .token as string;
    const successExchange = await app.handle(
      new Request('http://localhost/slp-console/bootstrap/exchange', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token: secondToken, pins: [] }),
      }),
    );
    expect(successExchange.status).toBe(200);
    const successBody = (await successExchange.json()) as {
      profiles: Array<{ profile: Record<string, unknown>; password?: string }>;
      conflicts: unknown[];
    };
    expect(successBody.conflicts).toEqual([]);
    expect(successBody.profiles).toHaveLength(1);
    expect(successBody.profiles[0].password).toBe('daemon-secret-pw');
    expect('password' in successBody.profiles[0].profile).toBe(false);
    expect('clientId' in successBody.profiles[0].profile).toBe(false);

    const matchingPinToken = (await asOwner.teams({ teamId }).slp.console.bootstrap.post()).data!
      .token as string;
    const matchingPinRes = await app.handle(
      new Request('http://localhost/slp-console/bootstrap/exchange', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          token: matchingPinToken,
          pins: [{ serverId: 'daemon-server-1', fingerprint: preview.data!.trustFingerprint }],
        }),
      }),
    );
    expect(matchingPinRes.status).toBe(200);
    const matchingPinBody = (await matchingPinRes.json()) as {
      profiles: Array<{ password?: string }>;
      conflicts: unknown[];
    };
    expect(matchingPinBody.conflicts).toEqual([]);
    expect(matchingPinBody.profiles).toHaveLength(1);
    expect(matchingPinBody.profiles[0].password).toBe('daemon-secret-pw');

    await asOwner.teams({ teamId }).slp.console.put({ passwordSyncEnabled: false });
    const offSwitchToken = (await asOwner.teams({ teamId }).slp.console.bootstrap.post()).data!
      .token as string;
    const offSwitchRes = await app.handle(
      new Request('http://localhost/slp-console/bootstrap/exchange', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token: offSwitchToken, pins: [] }),
      }),
    );
    expect(offSwitchRes.status).toBe(200);
    const offSwitchBody = (await offSwitchRes.json()) as {
      profiles: Array<{ password?: string }>;
    };
    expect(offSwitchBody.profiles).toHaveLength(1);
    expect(offSwitchBody.profiles[0].password).toBeUndefined();

    const expiredToken = (await asOwner.teams({ teamId }).slp.console.bootstrap.post()).data!
      .token as string;
    const expiredHash = createHash('sha256').update(expiredToken, 'utf8').digest('hex');
    await db
      .update(slpConsoleBootstrap)
      .set({ expiresAt: new Date(Date.now() - 5_000) })
      .where(eq(slpConsoleBootstrap.tokenHash, expiredHash));
    const expiredRes = await app.handle(
      new Request('http://localhost/slp-console/bootstrap/exchange', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token: expiredToken, pins: [] }),
      }),
    );
    expect(expiredRes.status).toBe(401);

    await flushAuditWrites();
    const auditRows = await db.select().from(auditEvent);
    const serializedAudit = JSON.stringify(auditRows);
    expect(serializedAudit).not.toContain('daemon-secret-pw');
    expect(serializedAudit).not.toContain('DaemonPubKey123==');
    expect(serializedAudit).not.toContain(plainToken);

    expect(
      (
        await asFirstKey
          .teams({ teamId })
          .slp.console.profiles({ profileId: saved.data!.id })
          .delete()
      ).status,
    ).toBe(403);
    expect(
      (
        await asOwner
          .teams({ teamId })
          .slp.console.profiles({ profileId: crypto.randomUUID() })
          .delete()
      ).status,
    ).toBe(404);

    const disabledEmbedToken = (await asOwner.teams({ teamId }).slp.console.bootstrap.post()).data!
      .token as string;
    await asOwner.teams({ teamId }).slp.console.put({ embedEnabled: false });
    const disabledEmbedRes = await app.handle(
      new Request('http://localhost/slp-console/bootstrap/exchange', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token: disabledEmbedToken, pins: [] }),
      }),
    );
    expect(disabledEmbedRes.status).toBe(403);
    expect(disabledEmbedRes.headers.get('cache-control')).toBe('no-store');
    await asOwner.teams({ teamId }).slp.console.put({ embedEnabled: true });

    const deleted = await asOwner
      .teams({ teamId })
      .slp.console.profiles({ profileId: saved.data!.id })
      .delete();
    expect(deleted.status).toBe(204);
    expect((await asOwner.teams({ teamId }).slp.console.profiles.get()).data).toEqual([]);
    expect((await asOwner.teams({ teamId }).slp.console.get()).data!.profileCount).toBe(0);
  });

  it('accepts Paseo automatic upgrade to protected security mode during bootstrap exchange', async () => {
    const { asOwner, teamId } = await setup();
    await asOwner.teams({ teamId }).slp.console.put({
      consoleOrigin: 'https://paseo.example.com',
      embedEnabled: true,
      passwordSyncEnabled: true,
    });

    const unpinnedOffer = {
      v: 2,
      serverId: 'srv_upgrade_test',
      daemonPublicKeyB64: 'UpgradePubKey456==',
      relay: { endpoint: 'relay.paseo.sh:443', useTls: true },
    };
    const pairingLink = `https://paseo.example.com/#offer=${Buffer.from(
      JSON.stringify(unpinnedOffer),
    ).toString('base64url')}`;

    const preview = await asOwner
      .teams({ teamId })
      .slp.console.pairing.preview.post({ pairingLink });
    expect(preview.status).toBe(200);
    expect(preview.data!.minimumSecurityMode).toBeNull();

    const saved = await asOwner.teams({ teamId }).slp.console.pairing.confirm.post({
      pairingLink,
      trustFingerprint: preview.data!.trustFingerprint,
      password: 'upgrade-secret-pw',
    });
    expect(saved.status).toBe(200);

    const protectedPin = computeTrustFingerprint({
      serverId: 'srv_upgrade_test',
      daemonPublicKeyB64: 'UpgradePubKey456==',
      relayEndpoint: 'relay.paseo.sh:443',
      useTls: true,
      minimumSecurityMode: 'protected',
    });
    const upgradeToken = (await asOwner.teams({ teamId }).slp.console.bootstrap.post()).data!
      .token as string;
    const upgradeRes = await app.handle(
      new Request('http://localhost/slp-console/bootstrap/exchange', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          token: upgradeToken,
          pins: [{ serverId: 'srv_upgrade_test', fingerprint: protectedPin }],
        }),
      }),
    );
    expect(upgradeRes.status).toBe(200);
    const upgradeBody = (await upgradeRes.json()) as {
      profiles: Array<{ profile: { serverId: string }; password?: string }>;
      conflicts: unknown[];
    };
    expect(upgradeBody.conflicts).toEqual([]);
    expect(upgradeBody.profiles).toHaveLength(1);
    expect(upgradeBody.profiles[0].profile.serverId).toBe('srv_upgrade_test');
    expect(upgradeBody.profiles[0].password).toBe('upgrade-secret-pw');

    const rotatedKeyPin = computeTrustFingerprint({
      serverId: 'srv_upgrade_test',
      daemonPublicKeyB64: 'RotatedKey789==',
      relayEndpoint: 'relay.paseo.sh:443',
      useTls: true,
      minimumSecurityMode: 'protected',
    });
    const mismatchToken = (await asOwner.teams({ teamId }).slp.console.bootstrap.post()).data!
      .token as string;
    const mismatchRes = await app.handle(
      new Request('http://localhost/slp-console/bootstrap/exchange', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          token: mismatchToken,
          pins: [{ serverId: 'srv_upgrade_test', fingerprint: rotatedKeyPin }],
        }),
      }),
    );
    expect(mismatchRes.status).toBe(200);
    const mismatchBody = (await mismatchRes.json()) as {
      profiles: unknown[];
      conflicts: Array<{ serverId: string }>;
    };
    expect(mismatchBody.profiles).toEqual([]);
    expect(mismatchBody.conflicts).toHaveLength(1);
    expect(mismatchBody.conflicts[0].serverId).toBe('srv_upgrade_test');
  });

  it('lists accessible user consoles across teams and renames console profiles', async () => {
    const { asOwner, asFirstKey, teamId } = await setup();
    const readerRole = await createRole(asOwner, 'MKT', {
      name: 'SLP reader',
      permissions: { slp_registry: { read: true } },
    });
    const asReader = await addProjectMember(asOwner, 'MKT', readerRole.data!.id);
    const stranger = await signUpTestUser({ name: 'Stranger' });
    const asStranger = authedApi(stranger.cookie);

    await asOwner.teams({ teamId }).slp.console.put({
      consoleOrigin: 'https://paseo.example.com',
      embedEnabled: true,
      passwordSyncEnabled: true,
    });

    const offer = {
      v: 2,
      serverId: 'srv_rename_test',
      daemonPublicKeyB64: 'RenamePubKey123==',
      relay: { endpoint: 'relay.paseo.sh:443', useTls: true },
    };
    const pairingLink = `https://paseo.example.com/#offer=${Buffer.from(
      JSON.stringify(offer),
    ).toString('base64url')}`;
    const preview = await asOwner
      .teams({ teamId })
      .slp.console.pairing.preview.post({ pairingLink });
    const saved = await asOwner.teams({ teamId }).slp.console.pairing.confirm.post({
      pairingLink,
      trustFingerprint: preview.data!.trustFingerprint,
      label: 'Initial Box',
      password: 'rename-secret-pw',
    });
    expect(saved.status).toBe(200);

    type ConsoleItem = {
      teamId: number;
      consoleOrigin: string | null;
      embedEnabled: boolean;
      passwordSyncEnabled: boolean;
      profileCount: number;
      canEdit: boolean;
    };
    const ownerConsoles = await asOwner.slp.consoles.get();
    expect(ownerConsoles.status).toBe(200);
    expect(
      (ownerConsoles.data as ConsoleItem[]).find((entry) => entry.teamId === teamId),
    ).toMatchObject({
      teamId,
      consoleOrigin: 'https://paseo.example.com',
      embedEnabled: true,
      passwordSyncEnabled: true,
      profileCount: 1,
      canEdit: true,
    });

    const readerConsoles = await asReader.slp.consoles.get();
    expect(readerConsoles.status).toBe(200);
    const readerList = readerConsoles.data as ConsoleItem[];
    expect(readerList[0]).toMatchObject({
      teamId,
      consoleOrigin: 'https://paseo.example.com',
      profileCount: 1,
      canEdit: false,
    });

    const strangerConsoles = await asStranger.slp.consoles.get();
    expect(strangerConsoles.status).toBe(200);
    expect((strangerConsoles.data as ConsoleItem[]).some((entry) => entry.teamId === teamId)).toBe(
      false,
    );

    expect(
      (
        await asFirstKey
          .teams({ teamId })
          .slp.console.profiles({ profileId: saved.data!.id })
          .patch({ label: 'Blocked' })
      ).status,
    ).toBe(403);
    expect(
      (
        await asOwner
          .teams({ teamId })
          .slp.console.profiles({ profileId: crypto.randomUUID() })
          .patch({ label: 'Missing' })
      ).status,
    ).toBe(404);

    const renamed = await asOwner
      .teams({ teamId })
      .slp.console.profiles({ profileId: saved.data!.id })
      .patch({ label: 'Renamed Studio' });
    expect(renamed.status).toBe(200);
    expect(renamed.data).toMatchObject({
      id: saved.data!.id,
      label: 'Renamed Studio',
      trustFingerprint: saved.data!.trustFingerprint,
      hasPassword: true,
    });

    const token = (await asOwner.teams({ teamId }).slp.console.bootstrap.post()).data!
      .token as string;
    const exchange = await app.handle(
      new Request('http://localhost/slp-console/bootstrap/exchange', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token, pins: [] }),
      }),
    );
    expect(exchange.status).toBe(200);
    const exchangeBody = (await exchange.json()) as {
      profiles: Array<{ profile: { label: string }; password?: string }>;
    };
    expect(exchangeBody.profiles[0].profile.label).toBe('Renamed Studio');
    expect(exchangeBody.profiles[0].password).toBe('rename-secret-pw');
  });
});
