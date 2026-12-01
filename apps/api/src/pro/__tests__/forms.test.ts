import { beforeEach, describe, expect, it } from 'bun:test';
import { authedApi, type Api, app, createProject } from '#tests/helpers/app';
import { signUpTestUser } from '#tests/helpers/auth';
import { resetDb } from '#tests/helpers/db';

// Public forms: admin CRUD over the planner routes, anonymous read and submit over the
// public ones. A submission files an issue in the configured column with the mapped
// fields, carries the required-question validation, and is rate-limited per IP.

async function setup() {
  const owner = await signUpTestUser({ name: 'Owner' });
  const asOwner = authedApi(owner.cookie);
  await createProject(asOwner, { key: 'MKT', name: 'Marketing' });
  return { asOwner };
}

const forms = (api: Api) => api.projects({ projectKey: 'MKT' }).forms;

async function createForm(api: Api, body: Record<string, unknown> = {}) {
  const res = await forms(api).post({
    name: 'Contact us',
    questions: [
      { id: 'q1', type: 'text', title: 'Subject', required: true },
      { id: 'q2', type: 'longtext', title: 'Details', required: false },
    ],
    ...body,
  } as never);
  return res;
}

async function publicGet(slug: string) {
  return app.handle(new Request(`http://localhost/p/forms/${slug}`));
}

async function publicSubmit(slug: string, body: Record<string, unknown>, ip = '1.1.1.1') {
  return app.handle(
    new Request(`http://localhost/p/forms/${slug}/submissions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': ip },
      body: JSON.stringify(body),
    }),
  );
}

describe('forms', () => {
  beforeEach(async () => {
    await resetDb();
  });

  it('creates, lists, updates and deletes a form as a project member', async () => {
    const { asOwner } = await setup();
    const res = await createForm(asOwner);
    expect(res.status).toBe(201);
    expect(res.data!.slug).toContain('contact-us');
    expect(res.data!.active).toBe(true);

    const list = await forms(asOwner).get();
    expect(list.data!).toHaveLength(1);

    const updated = await forms(asOwner)({ formId: res.data!.id }).patch({ active: false });
    expect(updated.status).toBe(200);
    expect(updated.data!.active).toBe(false);

    const removed = await forms(asOwner)({ formId: res.data!.id }).delete();
    expect([200, 204]).toContain(removed.status);
    expect((await forms(asOwner).get()).data!).toHaveLength(0);
  });

  it('refuses a mapping whose labels belong elsewhere', async () => {
    const { asOwner } = await setup();
    const res = await createForm(asOwner, { issueMapping: { labelIds: [99999] } });
    expect(res.status).toBe(400);
  });

  it('closes the admin routes to a stranger', async () => {
    const { asOwner } = await setup();
    await createForm(asOwner);
    const stranger = await signUpTestUser({ name: 'Stranger' });
    const asStranger = authedApi(stranger.cookie);
    expect((await forms(asStranger).get()).status).toBeOneOf([403, 404]);
    expect((await createForm(asStranger)).status).toBeOneOf([403, 404]);
  });

  it('serves the public shape without a session, never project internals', async () => {
    const { asOwner } = await setup();
    const res = await createForm(asOwner);
    const pub = await publicGet(res.data!.slug);
    expect(pub.status).toBe(200);
    const body = await pub.json();
    expect(body.name).toBe('Contact us');
    expect(body.questions).toHaveLength(2);
    expect(JSON.stringify(body)).not.toContain('issueMapping');
    expect(JSON.stringify(body)).not.toContain('projectId');
  });

  it('404s a disabled form publicly but keeps it in the admin list', async () => {
    const { asOwner } = await setup();
    const res = await createForm(asOwner, { active: false });
    expect((await publicGet(res.data!.slug)).status).toBe(404);
    expect((await forms(asOwner).get()).data!).toHaveLength(1);
  });

  it('validates required questions on submit', async () => {
    const { asOwner } = await setup();
    const res = await createForm(asOwner);
    const bad = await publicSubmit(res.data!.slug, {
      name: 'Jane',
      email: 'jane@example.com',
      answers: {},
    });
    expect(bad.status).toBe(400);
  });

  it('files an issue with the answers on submit', async () => {
    const { asOwner } = await setup();
    const res = await createForm(asOwner);
    const ok = await publicSubmit(res.data!.slug, {
      name: 'Jane',
      email: 'jane@example.com',
      answers: { q1: 'The export is broken', q2: 'It fails on big projects' },
    });
    expect(ok.status).toBe(201);
    const body = await ok.json();
    expect(body.issueIdentifier).toContain('MKT-');

    // The issue exists in the project, titled by the first text answer.
    const board = await asOwner.projects({ projectKey: 'MKT' }).issues.get();
    const items = board.data!.items ?? board.data!;
    const filed = (Array.isArray(items) ? items : []).find((row: { title: string }) =>
      row.title.includes('export is broken'),
    );
    expect(filed).toBeDefined();
  });

  it('rate-limits submissions per IP', async () => {
    const { asOwner } = await setup();
    const res = await createForm(asOwner);
    let last = 0;
    for (let i = 0; i < 11; i++) {
      const out = await publicSubmit(
        res.data!.slug,
        { name: 'Jane', email: 'jane@example.com', answers: { q1: `spam ${i}` } },
        '9.9.9.9',
      );
      last = out.status;
    }
    expect(last).toBe(429);
  });
});
