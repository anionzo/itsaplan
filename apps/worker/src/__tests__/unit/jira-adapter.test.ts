import { describe, it, expect } from 'bun:test';
import type { PinnedRequestInit } from '@repo/net';
import { AttachmentRejectedError } from '../../attachment-download';
import { SourceRateLimitedError } from '../../reader';
import {
  JiraReader,
  jiraApiBase,
  jiraAuthorization,
  jiraFileHeaders,
  jiraOffsetCursor,
  type JiraCredential,
} from '../../jira-adapter';
import type { JiraScope } from '../../jira-mapping';

const CLOUD: JiraCredential = {
  host: 'https://acme.atlassian.net',
  email: 'me@acme.test',
  apiToken: 'token1',
};
const CLOUD_AUTH = {
  Authorization: `Basic ${Buffer.from('me@acme.test:token1').toString('base64')}`,
};
const DC: JiraCredential = { baseUrl: 'https://jira.corp.test', pat: 'pat1' };
const SCOPE: JiraScope = { jiraProjectKey: 'PROJ', epicsAsInitiatives: true, memberEmails: {} };

interface SentRequest {
  url: string;
  init: PinnedRequestInit | undefined;
}

type Answer = Response | Error | (() => Response);

function readerAnswering(
  responses: Answer[],
  sent: SentRequest[] = [],
  credential: JiraCredential = CLOUD,
  scope = SCOPE,
) {
  const queue = [...responses];
  return new JiraReader(credential, scope, async (url, init) => {
    sent.push({ url, init });
    const next = queue.shift();
    if (!next) throw new Error(`unexpected request ${url}`);
    if (next instanceof Error) throw next;
    return typeof next === 'function' ? next() : next;
  });
}

function searchPage(issues: object[], startAt: number, total: number) {
  return Response.json({ startAt, maxResults: 50, total, issues });
}

function issueNode(key: string, fields: object = {}) {
  return {
    id: '10001',
    key,
    fields: {
      summary: key,
      issuetype: { id: '2', name: 'Story' },
      status: { id: '1', name: 'To Do', statusCategory: { key: 'new' } },
      created: '2026-01-01T00:00:00.000Z',
      updated: '2026-01-01T00:00:00.000Z',
      ...fields,
    },
  };
}

const fieldsEmpty = () => Response.json([]);
const projectMeta = () =>
  Response.json({
    key: 'PROJ',
    name: 'Project',
    issueTypes: [
      { id: '1', name: 'Epic', hierarchyLevel: 1 },
      { id: '2', name: 'Story', hierarchyLevel: 0 },
    ],
  });

describe('credential shapes', () => {
  it('builds the cloud and Data Center auth headers and api roots', () => {
    expect(jiraAuthorization(CLOUD)).toBe(CLOUD_AUTH.Authorization);
    expect(jiraAuthorization(DC)).toBe('Bearer pat1');
    expect(jiraApiBase(CLOUD)).toBe('https://acme.atlassian.net/rest/api/3');
    expect(jiraApiBase(DC)).toBe('https://jira.corp.test/rest/api/2');
    expect(jiraApiBase({ ...CLOUD, host: 'https://acme.atlassian.net/' })).toBe(
      'https://acme.atlassian.net/rest/api/3',
    );
  });

  it('gives the credential to the Jira host only', () => {
    const content = 'https://acme.atlassian.net/secure/attachment/1/a.png';
    expect(jiraFileHeaders(content, CLOUD)).toEqual(CLOUD_AUTH);
    expect(jiraFileHeaders('https://evil.test/a.png', CLOUD)).toBeUndefined();
    expect(jiraFileHeaders('https://acme.atlassian.net.evil.test/x', CLOUD)).toBeUndefined();
    expect(jiraFileHeaders('https://jira.corp.test/secure/a', DC)).toEqual({
      Authorization: 'Bearer pat1',
    });
  });
});

describe('JiraReader requests', () => {
  it('names the project and its browse address', async () => {
    const sent: SentRequest[] = [];
    const reader = readerAnswering([Response.json({ key: 'PROJ', name: 'Project X' })], sent);
    expect(await reader.describeSource()).toEqual({
      name: 'Project X',
      url: 'https://acme.atlassian.net/browse/PROJ',
    });
    expect(sent[0]!.url).toBe('https://acme.atlassian.net/rest/api/3/project/PROJ');
    expect(sent[0]!.init).toEqual({ headers: CLOUD_AUTH, timeoutMs: 15_000 });
  });

  it('flattens and dedupes the project statuses', async () => {
    const reader = readerAnswering([
      Response.json([
        { name: 'Story', statuses: [{ id: '1', name: 'To Do', statusCategory: { key: 'new' } }] },
        {
          name: 'Bug',
          statuses: [
            { id: '1', name: 'To Do', statusCategory: { key: 'new' } },
            { id: '3', name: 'Done', statusCategory: { key: 'done' } },
          ],
        },
      ]),
    ]);
    expect(await reader.listStates()).toEqual([
      { sourceId: '1', name: 'To Do', category: 'unstarted' },
      { sourceId: '3', name: 'Done', category: 'completed' },
    ]);
  });

  it('pages issues by offset and passes the cursor back verbatim', async () => {
    const sent: SentRequest[] = [];
    const first = Array.from({ length: 50 }, (_, i) => issueNode(`PROJ-${i + 1}`));
    const reader = readerAnswering(
      [
        searchPage(first, 0, 51),
        fieldsEmpty,
        projectMeta,
        searchPage([issueNode('PROJ-51')], 50, 51),
      ],
      sent,
    );
    // fieldIndex and epicTypeIds are cached on the reader, so the second page
    // only searches.

    const page1 = await reader.listIssues(null);
    expect(page1.items).toHaveLength(50);
    expect(page1.cursor).toBe(jiraOffsetCursor(50));
    const url1 = new URL(sent[0]!.url);
    expect(url1.pathname).toBe('/rest/api/3/search');
    expect(url1.searchParams.get('jql')).toBe('project = "PROJ" ORDER BY key ASC');
    expect(url1.searchParams.get('startAt')).toBe('0');

    const page2 = await reader.listIssues(page1.cursor);
    expect(page2.items).toHaveLength(1);
    expect(page2.cursor).toBeNull();
    expect(new URL(sent[3]!.url).searchParams.get('startAt')).toBe('50');
  });

  it('drops epic-level issues from the stream when epics are initiatives', async () => {
    const epic = issueNode('PROJ-7', { issuetype: { id: '1', name: 'Epic', hierarchyLevel: 1 } });
    const reader = readerAnswering(
      [searchPage([epic, issueNode('PROJ-8')], 0, 2), fieldsEmpty, projectMeta],
      sent0,
    );
    const page = await reader.listIssues(null);
    expect(page.items.map((i) => i.sourceId)).toEqual(['PROJ-8']);
  });
  const sent0: SentRequest[] = [];

  it('keeps epics in the stream when epicsAsInitiatives is off', async () => {
    const epic = issueNode('PROJ-7', { issuetype: { id: '1', name: 'Epic', hierarchyLevel: 1 } });
    const reader = readerAnswering(
      [searchPage([epic], 0, 1), fieldsEmpty, projectMeta],
      [],
      CLOUD,
      { ...SCOPE, epicsAsInitiatives: false },
    );
    const page = await reader.listIssues(null);
    expect(page.items.map((i) => i.sourceId)).toEqual(['PROJ-7']);
  });

  it('lists epics as initiatives through a type-filtered search', async () => {
    const sent: SentRequest[] = [];
    const epic = issueNode('PROJ-7', {
      issuetype: { id: '1', name: 'Epic', hierarchyLevel: 1 },
      status: { id: '4', name: 'Doing', statusCategory: { key: 'indeterminate' } },
    });
    const reader = readerAnswering([projectMeta, searchPage([epic], 0, 1)], sent);

    const initiatives = await reader.listInitiatives();
    expect(initiatives).toHaveLength(1);
    expect(initiatives[0]).toMatchObject({ sourceId: 'PROJ-7', status: 'active' });
    const jql = new URL(sent[1]!.url).searchParams.get('jql');
    expect(jql).toBe('project = "PROJ" AND issuetype in ("Epic") ORDER BY key ASC');
  });

  it('answers no initiatives when epics import as issues', async () => {
    const reader = readerAnswering([], [], CLOUD, { ...SCOPE, epicsAsInitiatives: false });
    expect(await reader.listInitiatives()).toEqual([]);
  });

  it('waits out a rate limit reading Retry-After, capped, and fails on other errors', async () => {
    const limited = readerAnswering([
      new Response('', { status: 429, headers: { 'retry-after': '5' } }),
    ]);
    const error = await limited.listLabels().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SourceRateLimitedError);
    expect((error as SourceRateLimitedError).retryAfterMs).toBe(5000);

    const capped = readerAnswering([
      new Response('', { status: 429, headers: { 'retry-after': '9999' } }),
    ]);
    expect(await capped.listLabels().catch((e) => e.retryAfterMs)).toBe(300_000);

    const plain = readerAnswering([new Response('', { status: 429 })]);
    expect(await plain.listLabels().catch((e) => e.retryAfterMs)).toBe(60_000);

    await expect(readerAnswering([new Response('', { status: 401 })]).listStates()).rejects.toThrow(
      'Jira request failed: HTTP 401',
    );
  });

  it('reads comments oldest first across pages', async () => {
    const sent: SentRequest[] = [];
    const comments = Array.from({ length: 100 }, (_, i) => ({
      id: `c${i}`,
      created: '2026-01-01T00:00:00.000Z',
      author: { displayName: 'Ada' },
      body: null,
    }));
    const reader = readerAnswering(
      [
        Response.json({ startAt: 0, maxResults: 100, total: 101, comments }),
        Response.json({
          startAt: 100,
          maxResults: 100,
          total: 101,
          comments: [
            {
              id: 'c100',
              created: '2026-01-03T00:00:00.000Z',
              author: { displayName: 'Sam' },
              body: null,
            },
          ],
        }),
      ],
      sent,
    );
    const result = await reader.listIssueComments('PROJ-1');
    expect(result).toHaveLength(101);
    expect(new URL(sent[1]!.url).searchParams.get('startAt')).toBe('100');
  });

  it('reads boards and their sprints as cycles, none without Jira Software', async () => {
    const sent: SentRequest[] = [];
    const reader = readerAnswering(
      [
        Response.json({ values: [{ id: 9 }], isLast: true }),
        Response.json({
          values: [
            {
              id: 3,
              name: 'Sprint 1',
              startDate: '2026-01-05T00:00:00.000Z',
              endDate: '2026-01-19T00:00:00.000Z',
            },
          ],
          isLast: true,
        }),
      ],
      sent,
    );
    expect(await reader.listCycles()).toEqual([
      { sourceId: '3', name: 'Sprint 1', startDate: '2026-01-05', endDate: '2026-01-19' },
    ]);
    expect(sent[0]!.url).toContain('/rest/agile/1.0/board?');
    expect(sent[1]!.url).toContain('/rest/agile/1.0/board/9/sprint?');

    const noAgile = readerAnswering([new Response('', { status: 404 })]);
    expect(await noAgile.listCycles()).toEqual([]);
  });

  it('fetches custom field definitions, and cloud select options', async () => {
    const sent: SentRequest[] = [];
    const reader = readerAnswering(
      [
        Response.json([
          {
            id: 'customfield_3',
            name: 'Color',
            custom: true,
            schema: { custom: 'com.atlassian.jira.plugin.system.customfieldtypes:select' },
          },
        ]),
        Response.json({ values: [{ id: '100' }] }),
        Response.json({ values: [{ value: 'red' }, { value: 'blue' }] }),
      ],
      sent,
    );
    expect(await reader.listCustomFields()).toEqual([
      { sourceId: 'customfield_3', name: 'Color', fieldType: 'select', options: ['red', 'blue'] },
    ]);
    expect(sent[1]!.url).toContain('/field/customfield_3/context');
    expect(sent[2]!.url).toContain('/field/customfield_3/context/100/option');
  });

  it('skips option lookups on Data Center', async () => {
    const sent: SentRequest[] = [];
    const reader = readerAnswering(
      [
        Response.json([
          {
            id: 'customfield_3',
            name: 'Color',
            custom: true,
            schema: { custom: 'com.atlassian.jira.plugin.system.customfieldtypes:select' },
          },
        ]),
      ],
      sent,
      DC,
    );
    expect(await reader.listCustomFields()).toEqual([
      { sourceId: 'customfield_3', name: 'Color', fieldType: 'select', options: [] },
    ]);
    expect(sent).toHaveLength(1);
  });

  it('reads attachments and links from the cached issue payload', async () => {
    const full = issueNode('PROJ-1', {
      attachment: [{ id: 'a1', filename: 'x.png', mimeType: 'image/png', size: 3 }],
      issuelinks: [
        {
          id: 'l1',
          type: { name: 'Blocks', inward: 'is blocked by', outward: 'blocks' },
          outwardIssue: { key: 'PROJ-2' },
        },
      ],
    });
    const reader = readerAnswering([searchPage([full], 0, 1), fieldsEmpty, projectMeta]);
    await reader.listIssues(null);

    const sent: SentRequest[] = [];
    const attachments = await reader.listIssueAttachments('PROJ-1');
    expect(attachments).toEqual([
      { sourceId: 'a1', filename: 'x.png', contentType: 'image/png', sizeBytes: 3 },
    ]);
    expect(await reader.listIssueRelations('PROJ-1')).toEqual([
      { kind: 'blocks', sourceIssueSourceId: 'PROJ-1', targetIssueSourceId: 'PROJ-2' },
    ]);
    expect(sent).toEqual([]);
  });
});

describe('resolveAttachmentDownload', () => {
  it('reads the content url fresh and walks redirects with the credential at home only', async () => {
    const sent: SentRequest[] = [];
    const content = 'https://acme.atlassian.net/secure/attachment/a1/shot.png';
    const signed = 'https://media.example.test/shot.png?sig=1';
    const reader = readerAnswering(
      [
        Response.json({ content }),
        new Response(null, { status: 302, headers: { location: signed } }),
        new Response('', { status: 200 }),
      ],
      sent,
    );
    expect(await reader.resolveAttachmentDownload('PROJ-1', 'a1')).toStrictEqual({ url: signed });
    expect(sent.slice(1).map((r) => [r.url, r.init?.headers])).toEqual([
      [content, CLOUD_AUTH],
      [signed, undefined],
    ]);
  });

  it('skips a file whose metadata has no content url', async () => {
    const reader = readerAnswering([Response.json({})]);
    await expect(reader.resolveAttachmentDownload('PROJ-1', 'gone')).rejects.toBeInstanceOf(
      AttachmentRejectedError,
    );
  });
});
