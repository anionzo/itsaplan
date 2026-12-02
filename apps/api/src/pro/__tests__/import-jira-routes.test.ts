import { beforeEach, describe, expect, it } from 'bun:test';
import { app, authedApi, createProject } from '#tests/helpers/app';
import { signUpTestUser } from '#tests/helpers/auth';
import { resetDb } from '#tests/helpers/db';

// The pro Jira import routes: access wiring and job creation through HTTP. The
// service functions are covered in import-jira.test.ts; the network-touching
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
  source: 'jira',
  host: 'https://example.atlassian.net',
  email: 'me@example.com',
  apiToken: 'token',
  jiraProjectKey: 'PROJ',
};

describe('pro jira import routes', () => {
  beforeEach(resetDb);

  it('creates a job for the project owner', async () => {
    const { owner, projectKey } = await setup();
    const { status, data } = await req(
      owner.cookie,
      'POST',
      `/projects/${projectKey}/import-jobs/jira`,
      validBody,
    );
    expect(status).toBe(201);
    expect(data.source).toBe('jira');
    expect(data.status).toBe('pending');

    const jobs = await req(owner.cookie, 'GET', `/projects/${projectKey}/import-jobs`);
    expect(jobs.data).toHaveLength(1);
    expect(jobs.data[0].source).toBe('jira');
  });

  it('rejects a project key starting with a digit with 400', async () => {
    const { owner, projectKey } = await setup();
    const { status } = await req(owner.cookie, 'POST', `/projects/${projectKey}/import-jobs/jira`, {
      ...validBody,
      jiraProjectKey: '1PROJ',
    });
    expect(status).toBe(400);
  });

  it('rejects a credential missing its half with 400', async () => {
    const { owner, projectKey } = await setup();
    const { status } = await req(owner.cookie, 'POST', `/projects/${projectKey}/import-jobs/jira`, {
      source: 'jira',
      host: 'https://x.atlassian.net',
      jiraProjectKey: 'PROJ',
    });
    expect(status).toBe(400);
  });

  it('refuses a non-member with 403', async () => {
    const { projectKey } = await setup();
    const outsider = await signUpTestUser({ name: 'Outsider' });
    const { status } = await req(
      outsider.cookie,
      'POST',
      `/projects/${projectKey}/import-jobs/jira`,
      validBody,
    );
    expect(status).toBe(403);
  });

  it('rejects a memberMap naming someone outside the project with 400', async () => {
    const { owner, projectKey } = await setup();
    const outsider = await signUpTestUser({ name: 'Outsider' });
    const { status } = await req(owner.cookie, 'POST', `/projects/${projectKey}/import-jobs/jira`, {
      ...validBody,
      memberMap: { '999888': outsider.userId },
    });
    expect(status).toBe(400);
  });

  it('accepts a memberMap naming the owner', async () => {
    const { owner, projectKey } = await setup();
    const { status } = await req(owner.cookie, 'POST', `/projects/${projectKey}/import-jobs/jira`, {
      ...validBody,
      memberMap: { '999888': owner.userId },
    });
    expect(status).toBe(201);
  });
});
