import { describe, it, expect } from 'bun:test';
import type { PinnedRequestInit } from '@repo/net';
import { HttpError } from '#shared/lib';
import {
  ASANA_API_URL,
  asanaJobFields,
  previewAsanaStates,
  testAsanaConnection,
  type AsanaFetch,
} from '../import-asana';

interface SentRequest {
  url: string;
  init: PinnedRequestInit | undefined;
}

function answering(responses: (Response | Error)[], sent: SentRequest[] = []): AsanaFetch {
  const queue = [...responses];
  return async (url, init) => {
    sent.push({ url, init });
    const next = queue.shift();
    if (!next) throw new Error(`unexpected request ${url}`);
    if (next instanceof Error) throw next;
    return next;
  };
}

function page<T>(data: T[], offset: string | null = null) {
  return Response.json({ data, next_page: offset ? { offset } : null });
}

async function httpError(promise: Promise<unknown>): Promise<HttpError> {
  const error = await promise.catch((e: unknown) => e);
  expect(error).toBeInstanceOf(HttpError);
  return error as HttpError;
}

const INPUT = {
  source: 'asana' as const,
  pat: '  1/123:abc  ',
  asanaProjectGid: '1234567890',
  sectionsAs: 'labels' as const,
};

describe('testAsanaConnection', () => {
  it('sends the trimmed token as a Bearer header and lists workspaces with projects', async () => {
    const sent: SentRequest[] = [];
    const fetch = answering(
      [
        page([{ gid: '111', name: 'Acme' }]),
        page([
          { gid: '222', name: 'Roadmap', archived: false },
          { gid: '223', name: 'Backlog', archived: false },
        ]),
        page([{ gid: '224', name: 'Zed', archived: true }]),
      ],
      sent,
    );

    expect(await testAsanaConnection(INPUT.pat, fetch)).toEqual({
      workspaces: [
        {
          gid: '111',
          name: 'Acme',
          projects: [
            { gid: '223', name: 'Backlog', archived: false },
            { gid: '222', name: 'Roadmap', archived: false },
            { gid: '224', name: 'Zed', archived: true },
          ],
        },
      ],
    });
    expect(sent[0]!.url).toBe(`${ASANA_API_URL}/workspaces?limit=100`);
    expect(sent[0]!.init).toEqual({
      headers: { Authorization: 'Bearer 1/123:abc' },
      timeoutMs: 15_000,
    });
    const projectsQuery = new URL(sent[1]!.url);
    expect(projectsQuery.searchParams.get('workspace')).toBe('111');
    expect(projectsQuery.searchParams.get('archived')).toBe('false');
    expect(new URL(sent[2]!.url).searchParams.get('archived')).toBe('true');
  });

  it('walks offset pages to the end', async () => {
    const sent: SentRequest[] = [];
    const fetch = answering(
      [
        page([{ gid: '111', name: 'Acme' }], 'tok-1'),
        page([{ gid: '112', name: 'Beta' }]),
        page([]),
        page([]),
        page([]),
        page([]),
      ],
      sent,
    );
    const result = await testAsanaConnection(INPUT.pat, fetch);
    expect(result.workspaces.map((w) => w.gid)).toEqual(['111', '112']);
    expect(new URL(sent[1]!.url).searchParams.get('offset')).toBe('tok-1');
  });

  it.each([
    [401, 400, 'Asana rejected the token.'],
    [429, 502, "Asana's rate limit was reached. Try again in a few minutes."],
    [500, 502, 'Asana request failed with status 500.'],
  ])('answers %i on HTTP %i', async (status, expected, message) => {
    const error = await httpError(
      testAsanaConnection(INPUT.pat, answering([new Response('', { status })])),
    );
    expect(error.status).toBe(expected);
    expect(error.message).toBe(message);
  });

  it('answers 502 when Asana cannot be reached', async () => {
    const error = await httpError(testAsanaConnection(INPUT.pat, answering([new Error('down')])));
    expect(error.status).toBe(502);
    expect(error.message).toBe('Asana could not be reached.');
  });

  it.each([
    ['an empty token', ' ', 'pat is required'],
    ['a token with whitespace', 'a b c', 'pat is not an Asana personal access token'],
  ])('refuses %s before calling Asana', async (_case, pat, message) => {
    const error = await httpError(testAsanaConnection(pat, answering([])));
    expect(error.status).toBe(400);
    expect(error.message).toBe(message);
  });
});

describe('previewAsanaStates', () => {
  it('maps sections to guessed categories and appends the synthetic states', async () => {
    const fetch = answering([
      page([
        { gid: '31', name: 'To Do' },
        { gid: '32', name: 'In progress' },
        { gid: '33', name: 'Done' },
      ]),
    ]);
    expect(await previewAsanaStates(INPUT.pat, '1234567890', fetch)).toEqual({
      states: [
        { id: '31', name: 'To Do', category: 'unstarted' },
        { id: '32', name: 'In progress', category: 'started' },
        { id: '33', name: 'Done', category: 'completed' },
        { id: 'asana:completed', name: 'Completed', category: 'completed' },
        { id: 'asana:no-section', name: 'No section', category: 'unstarted' },
      ],
    });
  });

  it('answers 400 for an unknown project', async () => {
    const error = await httpError(
      previewAsanaStates(INPUT.pat, '1234567890', answering([new Response('', { status: 404 })])),
    );
    expect(error.status).toBe(400);
    expect(error.message).toBe('Asana project not found.');
  });

  it('refuses a non-numeric project gid before calling Asana', async () => {
    const error = await httpError(previewAsanaStates(INPUT.pat, '../../x', answering([])));
    expect(error.status).toBe(400);
    expect(error.message).toBe('asanaProjectGid is not an Asana project gid');
  });
});

describe('asanaJobFields', () => {
  it('trims and stores the credential and config the worker reads back', async () => {
    const fields = await asanaJobFields(1, INPUT);
    expect(fields).toEqual({
      source: 'asana',
      credential: { pat: '1/123:abc' },
      config: { asanaProjectGid: '1234567890', sectionsAs: 'labels' },
    });
  });

  it('accepts initiatives as the sections target', async () => {
    const fields = await asanaJobFields(1, { ...INPUT, sectionsAs: 'initiatives' });
    expect(fields.config.sectionsAs).toBe('initiatives');
  });

  it.each([
    ['an empty gid', { asanaProjectGid: ' ' }, 'asanaProjectGid is required'],
    [
      'a non-numeric gid',
      { asanaProjectGid: 'abc' },
      'asanaProjectGid is not an Asana project gid',
    ],
    [
      'a missing sectionsAs',
      { sectionsAs: '' as 'labels' },
      "sectionsAs must be 'labels' or 'initiatives'",
    ],
  ])('refuses %s', async (_case, override, message) => {
    const error = await httpError(asanaJobFields(1, { ...INPUT, ...override }));
    expect(error.status).toBe(400);
    expect(error.message).toBe(message);
  });

  it('refuses a memberMap key that is not a gid, before any query', async () => {
    const error = await httpError(
      asanaJobFields(1, { ...INPUT, memberMap: { 'not-a-gid': 'user-1' } }),
    );
    expect(error.status).toBe(400);
    expect(error.message).toBe('memberMap names an Asana user gid that is not valid');
  });
});
