import { beforeEach, describe, expect, it } from 'bun:test';
import { app, authedApi, createProject } from '#tests/helpers/app';
import { signUpTestUser } from '#tests/helpers/auth';
import { resetDb } from '#tests/helpers/db';

// The pro Asana import routes: access wiring and job creation through HTTP. The
// service functions are covered in import-asana.test.ts; the network-touching
// routes (test-connection, preview) take no part here since they only forward.

async function req(
  cookie: string,
  method: string,
  path: string,
  body?: unknown,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
): Promise<{ status: number; data: any }> {
  const response = await app.handle(
    new Request(`http://localhost${path}`, {
      method,
      headers: { cookie, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );
  const text = await response.text();
  return { status: response.status, data: text ? JSON.parse(text) : null };
}

async function setup() {
  const owner = await signUpTestUser({ name: 'Root' });
  const ownerApi = authedApi(owner.cookie);
  const created = await createProject(ownerApi, { name: 'Import target', key: 'IMP' });
  return { owner, projectKey: created.data!.ref };
}

const validBody = {
  source: 'asana',
  pat: '1/123:abc',
  asanaProjectGid: '1234567890',
  sectionsAs: 'labels',
};

describe('pro asana import routes', () => {
  beforeEach(resetDb);

  it('creates a job for the project owner', async () => {
    const { owner, projectKey } = await setup();
    const { status, data } = await req(
      owner.cookie,
      'POST',
      `/projects/${projectKey}/import-jobs/asana`,
      validBody,
    );
    expect(status).toBe(201);
    expect(data.source).toBe('asana');
    expect(data.status).toBe('pending');

    const jobs = await req(owner.cookie, 'GET', `/projects/${projectKey}/import-jobs`);
    expect(jobs.data).toHaveLength(1);
    expect(jobs.data[0].source).toBe('asana');
  });

  it('rejects a bad sectionsAs with 400', async () => {
    const { owner, projectKey } = await setup();
    const { status } = await req(
      owner.cookie,
      'POST',
      `/projects/${projectKey}/import-jobs/asana`,
      {
        ...validBody,
        sectionsAs: 'columns',
      },
    );
    expect(status).toBe(400);
  });

  it('rejects a non-numeric project gid with 400', async () => {
    const { owner, projectKey } = await setup();
    const { status } = await req(
      owner.cookie,
      'POST',
      `/projects/${projectKey}/import-jobs/asana`,
      {
        ...validBody,
        asanaProjectGid: 'not-a-gid',
      },
    );
    expect(status).toBe(400);
  });

  it('refuses a non-member with 403', async () => {
    const { projectKey } = await setup();
    const outsider = await signUpTestUser({ name: 'Outsider' });
    const { status } = await req(
      outsider.cookie,
      'POST',
      `/projects/${projectKey}/import-jobs/asana`,
      validBody,
    );
    expect(status).toBe(403);
  });

  it('rejects a memberMap naming someone outside the project with 400', async () => {
    const { owner, projectKey } = await setup();
    const outsider = await signUpTestUser({ name: 'Outsider' });
    const { status } = await req(
      owner.cookie,
      'POST',
      `/projects/${projectKey}/import-jobs/asana`,
      {
        ...validBody,
        memberMap: { '999888': outsider.userId },
      },
    );
    expect(status).toBe(400);
  });

  it('accepts a memberMap naming the owner', async () => {
    const { owner, projectKey } = await setup();
    const { status } = await req(
      owner.cookie,
      'POST',
      `/projects/${projectKey}/import-jobs/asana`,
      {
        ...validBody,
        memberMap: { '999888': owner.userId },
      },
    );
    expect(status).toBe(201);
  });
});
