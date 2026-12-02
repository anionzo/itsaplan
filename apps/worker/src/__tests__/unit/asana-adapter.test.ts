import { describe, it, expect } from 'bun:test';
import type { PinnedRequestInit } from '@repo/net';
import { AttachmentRejectedError } from '../../attachment-download';
import { SourceRateLimitedError } from '../../reader';
import {
  ASANA_API_URL,
  AsanaReader,
  asanaAuthorization,
  asanaFileHeaders,
} from '../../asana-adapter';
import type { AsanaScope, AsanaTask } from '../../asana-mapping';

const CREDENTIAL = { pat: 'pat-token-1' };
const AUTH = { Authorization: 'Bearer pat-token-1' };
const SCOPE: AsanaScope = { projectGid: 'proj-1', sectionsAs: 'labels', memberEmails: {} };
const SIGNED = 'https://s3.example.test/bucket/file.png?signature=abc';

interface SentRequest {
  url: string;
  init: PinnedRequestInit | undefined;
}

function dataPage<T>(data: T[], offset: string | null = null) {
  return Response.json({ data, next_page: offset ? { offset } : null });
}

function task(gid: string, overrides: Partial<AsanaTask> = {}): AsanaTask {
  return {
    gid,
    name: `Task ${gid}`,
    notes: '',
    completed: false,
    created_at: '2026-01-01T10:00:00.000Z',
    modified_at: '2026-01-02T10:00:00.000Z',
    num_subtasks: 0,
    ...overrides,
  };
}

type Handler = (url: URL) => Response | undefined;

// A router fake: each handler answers the first pathname it matches, the fallthrough
// answers empty pages. Queue-free because a task's mapping fires user and field
// fetches in an order the test should not depend on.
function readerWith(
  routes: Record<string, Handler | Response>,
  sent: SentRequest[] = [],
  scope = SCOPE,
) {
  return new AsanaReader(CREDENTIAL, scope, async (url, init) => {
    sent.push({ url, init });
    const parsed = new URL(url);
    for (const [path, route] of Object.entries(routes)) {
      if (parsed.pathname === `/api/1.0${path}`) {
        const response = typeof route === 'function' ? route(parsed) : route;
        if (response) return response;
      }
    }
    return dataPage([]);
  });
}

describe('AsanaReader requests', () => {
  it('names the project and builds its web address from the workspace', async () => {
    const sent: SentRequest[] = [];
    const reader = readerWith(
      {
        '/projects/proj-1': Response.json({
          data: { gid: 'proj-1', name: 'Apollo', workspace: { gid: 'ws-1' } },
        }),
      },
      sent,
    );
    expect(await reader.describeSource()).toEqual({
      name: 'Apollo',
      url: 'https://app.asana.com/0/ws-1/proj-1',
    });
    expect(sent[0]!.init).toMatchObject({ headers: AUTH, timeoutMs: 15_000 });
  });

  it('gives a null address for a project without a workspace', async () => {
    const reader = readerWith({
      '/projects/proj-1': Response.json({ data: { gid: 'proj-1', name: 'Apollo' } }),
    });
    expect((await reader.describeSource()).url).toBeNull();
  });

  it('lists states from the sections plus the two synthetic states', async () => {
    const reader = readerWith({
      '/projects/proj-1/sections': dataPage([{ gid: 'sec-1', name: 'Doing' }]),
    });
    const states = await reader.listStates();
    expect(states.map((s) => s.sourceId)).toEqual(['sec-1', 'asana:completed', 'asana:no-section']);
    expect(states[0]!.category).toBe('started');
  });

  it('lists workspace tags, plus sections as labels in labels mode only', async () => {
    const routes = {
      '/projects/proj-1': () =>
        Response.json({
          data: { gid: 'proj-1', name: 'Apollo', workspace: { gid: 'ws-1' } },
        }),
      '/tags': () => dataPage([{ gid: 'tag-1', name: 'Bug', color: 'red' }]),
      '/projects/proj-1/sections': () => dataPage([{ gid: 'sec-1', name: 'To Do' }]),
    };
    const labelsMode = await readerWith(routes).listLabels();
    expect(labelsMode).toEqual([
      { sourceId: 'tag-1', name: 'Bug' },
      { sourceId: 'sec-1', name: 'To Do' },
    ]);
    const initiativesMode = await readerWith(routes, [], {
      ...SCOPE,
      sectionsAs: 'initiatives',
    }).listLabels();
    expect(initiativesMode).toEqual([{ sourceId: 'tag-1', name: 'Bug' }]);
  });

  it('lists initiatives in initiatives mode only', async () => {
    const routes = {
      '/projects/proj-1/sections': dataPage([{ gid: 'sec-1', name: 'To Do' }]),
    };
    expect(await readerWith(routes).listInitiatives()).toEqual([]);
    const initiatives = await readerWith(routes, [], {
      ...SCOPE,
      sectionsAs: 'initiatives',
    }).listInitiatives();
    expect(initiatives).toHaveLength(1);
    expect(initiatives[0]).toMatchObject({ sourceId: 'sec-1', title: 'To Do', status: 'active' });
  });

  it('passes the offset token back verbatim and stops on a null cursor', async () => {
    const sent: SentRequest[] = [];
    const reader = readerWith(
      {
        '/tasks': (url) => {
          if (!url.searchParams.has('offset')) return dataPage([task('t1')], 'tok-abc');
          return dataPage([task('t2')]);
        },
      },
      sent,
    );

    const first = await reader.listIssues(null);
    expect(first.items.map((i) => i.sourceId)).toEqual(['t1']);
    expect(first.cursor).toBe('tok-abc');

    const second = await reader.listIssues(first.cursor);
    expect(second.items.map((i) => i.sourceId)).toEqual(['t2']);
    expect(second.cursor).toBeNull();
    expect(
      new URL(sent.find((r) => r.url.includes('offset'))!.url).searchParams.get('offset'),
    ).toBe('tok-abc');
  });

  it('expands subtasks right after their parent, parent first', async () => {
    const reader = readerWith({
      '/tasks': dataPage([task('t1', { num_subtasks: 1 }), task('t2')]),
      '/tasks/t1/subtasks': dataPage([task('t1-sub'), task('t1-sub2', { num_subtasks: 0 })]),
    });
    const page = await reader.listIssues(null);
    expect(page.items.map((i) => i.sourceId)).toEqual(['t1', 't1-sub', 't1-sub2', 't2']);
    expect(page.items[1]!.parentSourceId).toBe('t1');
  });

  it('resolves assignee and follower emails through the user records', async () => {
    const sent: SentRequest[] = [];
    const reader = readerWith(
      {
        '/tasks': dataPage([
          task('t1', {
            assignee: { gid: 'u1' },
            followers: [{ gid: 'u1' }, { gid: 'u2' }],
            memberships: [{ project: { gid: 'proj-1' }, section: { gid: 'sec-1' } }],
          }),
        ]),
        '/users/u1': Response.json({ data: { email: 'ada@example.com', name: 'Ada' } }),
        '/users/u2': new Response('not found', { status: 404 }),
      },
      sent,
    );
    const page = await reader.listIssues(null);
    expect(page.items[0]).toMatchObject({
      assigneeEmail: 'ada@example.com',
      watcherEmails: [],
    });
    expect(sent.some((r) => r.url.includes('/users/u1'))).toBe(true);
  });

  it('maps dependencies to blocking relations, the dependency blocking the task', async () => {
    const reader = readerWith({
      '/tasks/t1/dependencies': dataPage([{ gid: 'd1' }, { gid: 'd2' }]),
    });
    expect(await reader.listIssueRelations('t1')).toEqual([
      { kind: 'blocks', sourceIssueSourceId: 'd1', targetIssueSourceId: 't1' },
      { kind: 'blocks', sourceIssueSourceId: 'd2', targetIssueSourceId: 't1' },
    ]);
  });

  it('reads all story pages and keeps comments only', async () => {
    const story = (gid: string, type: string, created: string) => ({
      gid,
      type,
      text: gid,
      created_at: created,
      created_by: { gid: 'u1', name: 'Ada' },
    });
    let pages = 0;
    const reader = readerWith({
      '/tasks/t1/stories': (url) => {
        pages++;
        if (!url.searchParams.has('offset')) {
          return dataPage([story('s1', 'comment', '2026-01-01T00:00:00.000Z')], 'tok');
        }
        return dataPage([
          story('s2', 'system', '2026-01-02T00:00:00.000Z'),
          story('s3', 'comment', '2026-01-03T00:00:00.000Z'),
        ]);
      },
      '/users/u1': Response.json({ data: { email: 'ada@example.com', name: 'Ada' } }),
    });
    const comments = await reader.listIssueComments('t1');
    expect(pages).toBe(2);
    expect(comments.map((c) => c.sourceId)).toEqual(['s1', 's3']);
    expect(comments[0]).toMatchObject({ authorEmail: 'ada@example.com', authorName: 'Ada' });
  });

  it('reads custom fields from the project settings', async () => {
    const reader = readerWith({
      '/projects/proj-1/custom_field_settings': dataPage([
        {
          custom_field: {
            gid: 'f1',
            name: 'Priority',
            resource_subtype: 'enum',
            enum_options: [{ gid: 'o1', name: 'High', enabled: true }],
          },
        },
        { custom_field: { gid: 'f2', name: 'People', resource_subtype: 'people' } },
      ]),
    });
    expect(await reader.listCustomFields()).toEqual([
      { sourceId: 'f1', name: 'Priority', fieldType: 'select', options: ['High'] },
    ]);
  });

  it('waits out a rate limit, reading Retry-After when present', async () => {
    const limited = new AsanaReader(
      CREDENTIAL,
      SCOPE,
      async () => new Response('', { status: 429, headers: { 'retry-after': '12' } }),
    );
    const err = await limited.describeSource().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SourceRateLimitedError);
    expect((err as SourceRateLimitedError).retryAfterMs).toBe(12_000);

    const noHeader = new AsanaReader(
      CREDENTIAL,
      SCOPE,
      async () => new Response('', { status: 429 }),
    );
    const err2 = await noHeader.describeSource().catch((e: unknown) => e);
    expect((err2 as SourceRateLimitedError).retryAfterMs).toBe(30_000);
  });

  it('fails on any other error status', async () => {
    const reader = new AsanaReader(
      CREDENTIAL,
      SCOPE,
      async () => new Response('', { status: 401 }),
    );
    await expect(reader.describeSource()).rejects.toThrow('Asana request failed: HTTP 401');
  });
});

describe('resolveAttachmentDownload', () => {
  const API_DOWNLOAD = `${ASANA_API_URL}/attachments/a1/download?x=1`;

  it('follows the redirect to storage and never sends the token past Asana', async () => {
    const sent: SentRequest[] = [];
    const withStorage = new AsanaReader(CREDENTIAL, SCOPE, async (url, init) => {
      sent.push({ url, init });
      const parsed = new URL(url);
      if (parsed.pathname === '/api/1.0/attachments/a1') {
        return Response.json({ data: { download_url: API_DOWNLOAD } });
      }
      if (url === API_DOWNLOAD) {
        return new Response(null, { status: 302, headers: { location: SIGNED } });
      }
      if (url.startsWith('https://s3.example.test/')) return new Response('', { status: 200 });
      throw new Error(`unexpected request ${url}`);
    });
    expect(await withStorage.resolveAttachmentDownload('t1', 'a1')).toStrictEqual({
      url: SIGNED,
    });
    expect(sent.slice(-2).map((r) => [r.url, r.init?.headers])).toEqual([
      [API_DOWNLOAD, AUTH],
      [SIGNED, undefined],
    ]);
  });

  it('skips an attachment with no download url', async () => {
    const reader = readerWith({
      '/attachments/a1': Response.json({ data: { download_url: null } }),
    });
    await expect(reader.resolveAttachmentDownload('t1', 'a1')).rejects.toBeInstanceOf(
      AttachmentRejectedError,
    );
  });
});

describe('asanaFileHeaders', () => {
  it('gives the token to Asana over https only', () => {
    expect(asanaFileHeaders(`${ASANA_API_URL}/x`, CREDENTIAL)).toEqual(AUTH);
    expect(asanaFileHeaders(SIGNED, CREDENTIAL)).toBeUndefined();
    expect(asanaFileHeaders('https://app.asana.com.evil.test/x', CREDENTIAL)).toBeUndefined();
    expect(asanaFileHeaders('http://app.asana.com/x', CREDENTIAL)).toBeUndefined();
  });

  it('is a Bearer header', () => {
    expect(asanaAuthorization(CREDENTIAL)).toBe('Bearer pat-token-1');
  });
});
