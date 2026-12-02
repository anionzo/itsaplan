import { describe, it, expect } from 'bun:test';
import type { PinnedRequestInit } from '@repo/net';
import { HttpError } from '#shared/lib';
import {
  jiraJobFields,
  previewJiraStates,
  testJiraConnection,
  type CreateJiraImportJobInput,
  type JiraFetch,
} from '../import-jira';

interface SentRequest {
  url: string;
  init: PinnedRequestInit | undefined;
}

function answering(responses: (Response | Error)[], sent: SentRequest[] = []): JiraFetch {
  const queue = [...responses];
  return async (url, init) => {
    sent.push({ url, init });
    const next = queue.shift();
    if (!next) throw new Error(`unexpected request ${url}`);
    if (next instanceof Error) throw next;
    return next;
  };
}

async function httpError(promise: Promise<unknown>): Promise<HttpError> {
  const error = await promise.catch((e: unknown) => e);
  expect(error).toBeInstanceOf(HttpError);
  return error as HttpError;
}

const CLOUD_INPUT: CreateJiraImportJobInput = {
  source: 'jira',
  host: ' https://acme.atlassian.net/ ',
  email: 'me@acme.test',
  apiToken: 'token1',
  jiraProjectKey: 'PROJ',
};

const DC_INPUT: CreateJiraImportJobInput = {
  source: 'jira',
  baseUrl: 'https://jira.corp.test',
  pat: 'pat1',
  jiraProjectKey: 'PROJ',
};

const CLOUD_AUTH = `Basic ${Buffer.from('me@acme.test:token1').toString('base64')}`;

describe('testJiraConnection', () => {
  it('lists the cloud projects with basic auth, paging to the end', async () => {
    const sent: SentRequest[] = [];
    const fetch = answering(
      [
        Response.json({
          startAt: 0,
          maxResults: 100,
          total: 2,
          isLast: false,
          values: [{ key: 'PROJ', name: 'Project' }],
        }),
        Response.json({
          startAt: 1,
          maxResults: 100,
          total: 2,
          isLast: true,
          values: [{ key: 'ABC', name: 'Alphabet' }],
        }),
      ],
      sent,
    );

    expect(await testJiraConnection(CLOUD_INPUT, fetch)).toEqual({
      projects: [
        { key: 'ABC', name: 'Alphabet' },
        { key: 'PROJ', name: 'Project' },
      ],
    });
    expect(sent).toHaveLength(2);
    const first = new URL(sent[0]!.url);
    expect(first.origin + first.pathname).toBe(
      'https://acme.atlassian.net/rest/api/3/project/search',
    );
    expect(first.searchParams.get('startAt')).toBe('0');
    expect(new URL(sent[1]!.url).searchParams.get('startAt')).toBe('1');
    expect(sent[0]!.init).toEqual({ headers: { Authorization: CLOUD_AUTH }, timeoutMs: 15_000 });
  });

  it('lists the Data Center projects in one read with the bearer token', async () => {
    const sent: SentRequest[] = [];
    const fetch = answering([Response.json([{ key: 'PROJ', name: 'Project' }])], sent);
    expect(await testJiraConnection(DC_INPUT, fetch)).toEqual({
      projects: [{ key: 'PROJ', name: 'Project' }],
    });
    expect(sent[0]!.url).toBe('https://jira.corp.test/rest/api/2/project');
    expect(sent[0]!.init).toEqual({ headers: { Authorization: 'Bearer pat1' }, timeoutMs: 15_000 });
  });

  it('answers 400 when Jira rejects the credential', async () => {
    const fetch = answering([new Response('', { status: 401 })]);
    const error = await httpError(testJiraConnection(CLOUD_INPUT, fetch));
    expect([error.status, error.message]).toEqual([400, 'Jira rejected the credential.']);
  });

  it('answers 502 on a rate limit, an unreachable Jira, or a failed request', async () => {
    const limited = answering([new Response('', { status: 429 })]);
    expect((await httpError(testJiraConnection(CLOUD_INPUT, limited))).message).toBe(
      "Jira's rate limit was reached. Try again in a few minutes.",
    );
    const down = answering([new Error('connect ECONNREFUSED')]);
    expect((await httpError(testJiraConnection(CLOUD_INPUT, down))).message).toBe(
      'Jira could not be reached.',
    );
    const broken = answering([new Response('oops', { status: 500 })]);
    const error = await httpError(testJiraConnection(CLOUD_INPUT, broken));
    expect([error.status, error.message]).toEqual([502, 'Jira request failed with status 500.']);
  });

  it('refuses a mixed or incomplete credential without calling Jira', async () => {
    const sent: SentRequest[] = [];
    const fetch = answering([], sent);
    expect((await httpError(testJiraConnection({ ...CLOUD_INPUT, pat: 'x' }, fetch))).message).toBe(
      'give either the cloud host, email and apiToken, or baseUrl and pat',
    );
    expect(
      (await httpError(testJiraConnection({ ...CLOUD_INPUT, email: '' }, fetch))).message,
    ).toBe('email is required');
    expect((await httpError(testJiraConnection({ ...DC_INPUT, pat: ' ' }, fetch))).message).toBe(
      'pat is required',
    );
    expect(
      (await httpError(testJiraConnection({ ...CLOUD_INPUT, host: 'not a url' }, fetch))).message,
    ).toBe('host must be a valid URL');
    expect(sent).toEqual([]);
  });
});

describe('previewJiraStates', () => {
  it('lists deduped statuses with the category each maps to', async () => {
    const sent: SentRequest[] = [];
    const fetch = answering(
      [
        Response.json([
          {
            name: 'Story',
            statuses: [
              { id: '1', name: 'To Do', statusCategory: { key: 'new' } },
              { id: '2', name: 'In Progress', statusCategory: { key: 'indeterminate' } },
            ],
          },
          {
            name: 'Bug',
            statuses: [
              { id: '1', name: 'To Do', statusCategory: { key: 'new' } },
              { id: '3', name: 'Done', statusCategory: { key: 'done' } },
            ],
          },
        ]),
      ],
      sent,
    );

    expect(await previewJiraStates(CLOUD_INPUT, fetch)).toEqual({
      states: [
        { id: '1', name: 'To Do', category: 'unstarted' },
        { id: '2', name: 'In Progress', category: 'started' },
        { id: '3', name: 'Done', category: 'completed' },
      ],
    });
    expect(sent[0]!.url).toBe('https://acme.atlassian.net/rest/api/3/project/PROJ/statuses');
  });

  it('answers 400 when the project does not exist', async () => {
    const fetch = answering([new Response('', { status: 404 })]);
    const error = await httpError(previewJiraStates(CLOUD_INPUT, fetch));
    expect([error.status, error.message]).toEqual([400, 'Jira project not found.']);
  });
});

describe('jiraJobFields', () => {
  it('stores the cloud credential and the config the worker reads', async () => {
    expect(await jiraJobFields(1, CLOUD_INPUT)).toEqual({
      source: 'jira',
      credential: { host: 'https://acme.atlassian.net', email: 'me@acme.test', apiToken: 'token1' },
      config: { jiraProjectKey: 'PROJ', epicsAsInitiatives: true },
    });
  });

  it('stores the Data Center credential, normalizes the key and honors the epic choice', async () => {
    const fields = await jiraJobFields(1, {
      ...DC_INPUT,
      baseUrl: 'https://jira.corp.test/jira/',
      jiraProjectKey: ' proj ',
      epicsAsInitiatives: false,
    });
    expect(fields.credential).toEqual({ baseUrl: 'https://jira.corp.test/jira', pat: 'pat1' });
    expect(fields.config).toEqual({ jiraProjectKey: 'PROJ', epicsAsInitiatives: false });
  });

  it('refuses a key that is not a Jira project key', async () => {
    await expect(jiraJobFields(1, { ...CLOUD_INPUT, jiraProjectKey: ' ' })).rejects.toThrow(
      'jiraProjectKey is required',
    );
    await expect(jiraJobFields(1, { ...CLOUD_INPUT, jiraProjectKey: '1PROJ' })).rejects.toThrow(
      'jiraProjectKey is not a Jira project key',
    );
  });
});
