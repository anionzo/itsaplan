import { describe, it, expect } from 'bun:test';
import {
  ASANA_COMPLETED_STATE_ID,
  ASANA_NO_SECTION_STATE_ID,
  asanaDependencyRelations,
  asanaNotesToMarkdown,
  asanaSectionLabels,
  asanaTaskSectionGid,
  mapAsanaAttachments,
  mapAsanaComments,
  mapAsanaCustomFields,
  mapAsanaCustomFieldValues,
  mapAsanaInitiatives,
  mapAsanaLabels,
  mapAsanaStates,
  mapAsanaTask,
  type AsanaScope,
  type AsanaTask,
} from '../../asana-mapping';

const SCOPE_LABELS: AsanaScope = {
  projectGid: 'proj-1',
  sectionsAs: 'labels',
  memberEmails: { 'user-manual': 'manual@example.com' },
};
const SCOPE_INITIATIVES: AsanaScope = { ...SCOPE_LABELS, sectionsAs: 'initiatives' };

function task(gid: string, overrides: Partial<AsanaTask> = {}): AsanaTask {
  return {
    gid,
    name: `Task ${gid}`,
    notes: '',
    completed: false,
    created_at: '2026-01-01T10:00:00.000Z',
    modified_at: '2026-01-02T10:00:00.000Z',
    permalink_url: `https://app.asana.com/0/0/${gid}`,
    ...overrides,
  };
}

const SECTIONS = [
  { gid: 'sec-1', name: 'To Do' },
  { gid: 'sec-2', name: 'In progress' },
  { gid: 'sec-3', name: 'Done' },
];

describe('mapAsanaStates', () => {
  it('makes one state per section plus the completed and no-section states', () => {
    expect(mapAsanaStates(SECTIONS)).toEqual([
      { sourceId: 'sec-1', name: 'To Do', category: 'unstarted' },
      { sourceId: 'sec-2', name: 'In progress', category: 'started' },
      { sourceId: 'sec-3', name: 'Done', category: 'completed' },
      { sourceId: ASANA_COMPLETED_STATE_ID, name: 'Completed', category: 'completed' },
      { sourceId: ASANA_NO_SECTION_STATE_ID, name: 'No section', category: 'unstarted' },
    ]);
  });
});

describe('mapAsanaLabels', () => {
  it('maps tags by gid and drops the named color', () => {
    expect(mapAsanaLabels([{ gid: 't1', name: 'Bug', color: 'red' }])).toEqual([
      { sourceId: 't1', name: 'Bug' },
    ]);
  });

  it('maps sections to labels in labels mode', () => {
    expect(asanaSectionLabels(SECTIONS)).toEqual([
      { sourceId: 'sec-1', name: 'To Do' },
      { sourceId: 'sec-2', name: 'In progress' },
      { sourceId: 'sec-3', name: 'Done' },
    ]);
  });
});

describe('mapAsanaInitiatives', () => {
  it('makes an active initiative per section with the fallback timestamp', () => {
    const initiatives = mapAsanaInitiatives(SECTIONS, '2026-02-01T00:00:00.000Z');
    expect(initiatives).toHaveLength(3);
    expect(initiatives[0]).toMatchObject({
      sourceId: 'sec-1',
      title: 'To Do',
      status: 'active',
      createdAt: '2026-02-01T00:00:00.000Z',
    });
  });

  it('prefers the section created_at when present', () => {
    const [initiative] = mapAsanaInitiatives(
      [{ gid: 'sec-9', name: 'X', created_at: '2025-05-05T05:05:05.000Z' }],
      '2026-02-01T00:00:00.000Z',
    );
    expect(initiative!.createdAt).toBe('2025-05-05T05:05:05.000Z');
  });
});

describe('mapAsanaCustomFields', () => {
  it('maps the mappable types and skips the rest', () => {
    const defs = [
      { gid: 'f-text', name: 'Text', resource_subtype: 'text' },
      { gid: 'f-num', name: 'Num', resource_subtype: 'number' },
      {
        gid: 'f-enum',
        name: 'Enum',
        resource_subtype: 'enum',
        enum_options: [
          { gid: 'o1', name: 'Low', enabled: true },
          { gid: 'o2', name: 'High', enabled: false },
        ],
      },
      {
        gid: 'f-multi',
        name: 'Multi',
        resource_subtype: 'multi_enum',
        enum_options: [{ gid: 'o3', name: 'A' }],
      },
      { gid: 'f-date', name: 'Date', resource_subtype: 'date' },
      { gid: 'f-people', name: 'People', resource_subtype: 'people' },
      { gid: 'f-formula', name: 'Formula', resource_subtype: 'formula' },
    ];
    expect(mapAsanaCustomFields(defs)).toEqual([
      { sourceId: 'f-text', name: 'Text', fieldType: 'text', options: [] },
      { sourceId: 'f-num', name: 'Num', fieldType: 'number', options: [] },
      { sourceId: 'f-enum', name: 'Enum', fieldType: 'select', options: ['Low'] },
      { sourceId: 'f-multi', name: 'Multi', fieldType: 'multi_select', options: ['A'] },
      { sourceId: 'f-date', name: 'Date', fieldType: 'date', options: [] },
    ]);
  });
});

describe('mapAsanaCustomFieldValues', () => {
  const defs = [
    { gid: 'f-text', name: 'Text', resource_subtype: 'text' },
    { gid: 'f-num', name: 'Num', resource_subtype: 'number' },
    { gid: 'f-enum', name: 'Enum', resource_subtype: 'enum' },
    { gid: 'f-multi', name: 'Multi', resource_subtype: 'multi_enum' },
    { gid: 'f-date', name: 'Date', resource_subtype: 'date' },
    { gid: 'f-people', name: 'People', resource_subtype: 'people' },
  ];

  it('reads each value by the field type', () => {
    expect(
      mapAsanaCustomFieldValues(
        [
          { gid: 'f-text', text_value: 'hello' },
          { gid: 'f-num', number_value: 42 },
          { gid: 'f-enum', enum_value: { gid: 'o1', name: 'Low' } },
          {
            gid: 'f-multi',
            multi_enum_values: [
              { gid: 'o2', name: 'A' },
              { gid: 'o3', name: 'B' },
            ],
          },
          { gid: 'f-date', date_value: { date: '2026-03-04' } },
          { gid: 'f-people', text_value: 'someone' },
        ],
        defs,
      ),
    ).toEqual([
      { fieldSourceId: 'f-text', value: 'hello' },
      { fieldSourceId: 'f-num', value: 42 },
      { fieldSourceId: 'f-enum', value: 'Low' },
      { fieldSourceId: 'f-multi', value: ['A', 'B'] },
      { fieldSourceId: 'f-date', value: '2026-03-04' },
    ]);
  });

  it('reads a date_time as its date part and drops empty values', () => {
    expect(
      mapAsanaCustomFieldValues(
        [
          { gid: 'f-date', date_value: { date_time: '2026-03-04T10:00:00.000Z' } },
          { gid: 'f-text', text_value: null },
          { gid: 'f-multi', multi_enum_values: [] },
          { gid: 'f-unknown', text_value: 'x' },
        ],
        defs,
      ),
    ).toEqual([{ fieldSourceId: 'f-date', value: '2026-03-04' }]);
  });
});

describe('asanaNotesToMarkdown', () => {
  it('keeps paragraphs and trims trailing whitespace', () => {
    expect(asanaNotesToMarkdown('first line  \n\nsecond paragraph\n')).toBe(
      'first line\n\nsecond paragraph',
    );
  });
});

describe('asanaTaskSectionGid', () => {
  it('reads the section of the imported project only', () => {
    const t = task('x', {
      memberships: [
        { project: { gid: 'other' }, section: { gid: 'sec-other' } },
        { project: { gid: 'proj-1' }, section: { gid: 'sec-1' } },
      ],
    });
    expect(asanaTaskSectionGid(t, 'proj-1')).toBe('sec-1');
    expect(asanaTaskSectionGid(task('y'), 'proj-1')).toBeNull();
  });
});

describe('mapAsanaTask', () => {
  const emails = new Map([
    ['user-1', 'ada@example.com'],
    ['user-2', null],
  ] as [string, string | null][]);

  it('maps an incomplete task to its section state', () => {
    const issue = mapAsanaTask(
      task('t1', {
        memberships: [{ project: { gid: 'proj-1' }, section: { gid: 'sec-1' } }],
        assignee: { gid: 'user-1' },
        followers: [{ gid: 'user-1' }, { gid: 'user-2' }, { gid: 'user-manual' }],
        tags: [{ gid: 'tag-1', name: 'Bug' }],
        due_on: '2026-04-01',
        start_on: '2026-03-01',
      }),
      SCOPE_LABELS,
      [],
      emails,
    );
    expect(issue).toMatchObject({
      sourceId: 't1',
      stateSourceId: 'sec-1',
      initiativeSourceId: null,
      assigneeEmail: 'ada@example.com',
      watcherEmails: ['manual@example.com'],
      labelSourceIds: ['tag-1', 'sec-1'],
      dueDate: '2026-04-01',
      startDate: '2026-03-01',
      archivedAt: null,
    });
    expect(issue.descriptionMarkdown).toBe('Imported from Asana: https://app.asana.com/0/0/t1');
  });

  it('maps a completed task to the completed state whatever its section', () => {
    const issue = mapAsanaTask(
      task('t2', {
        completed: true,
        memberships: [{ project: { gid: 'proj-1' }, section: { gid: 'sec-1' } }],
      }),
      SCOPE_LABELS,
      [],
      new Map(),
    );
    expect(issue.stateSourceId).toBe(ASANA_COMPLETED_STATE_ID);
  });

  it('maps an incomplete task without a section to the no-section state', () => {
    const issue = mapAsanaTask(task('t3'), SCOPE_LABELS, [], new Map());
    expect(issue.stateSourceId).toBe(ASANA_NO_SECTION_STATE_ID);
    expect(issue.labelSourceIds).toEqual([]);
  });

  it('joins the initiative in initiatives mode instead of labeling', () => {
    const issue = mapAsanaTask(
      task('t4', {
        memberships: [{ project: { gid: 'proj-1' }, section: { gid: 'sec-2' } }],
      }),
      SCOPE_INITIATIVES,
      [],
      new Map(),
    );
    expect(issue.initiativeSourceId).toBe('sec-2');
    expect(issue.labelSourceIds).toEqual([]);
  });

  it('keeps the parent gid, preferring the task payload over the walk override', () => {
    expect(
      mapAsanaTask(task('t5', { parent: { gid: 'p1' } }), SCOPE_LABELS, [], new Map(), 'p2')
        .parentSourceId,
    ).toBe('p1');
    expect(mapAsanaTask(task('t6'), SCOPE_LABELS, [], new Map(), 'p2').parentSourceId).toBe('p2');
  });
});

describe('mapAsanaComments', () => {
  it('keeps comment stories only, oldest first, with the email fallback chain', () => {
    const stories = [
      {
        gid: 's2',
        type: 'comment',
        text: 'second',
        created_at: '2026-01-02T00:00:00.000Z',
        created_by: { gid: 'user-2', name: 'Grace' },
      },
      { gid: 's1', type: 'system', text: 'system', created_at: '2026-01-01T00:00:00.000Z' },
      {
        gid: 's0',
        type: 'comment',
        text: 'first',
        created_at: '2026-01-01T12:00:00.000Z',
        created_by: { gid: 'user-1', name: 'Ada' },
      },
    ];
    const emails = new Map<string, string | null>([['user-1', 'ada@example.com']]);
    const comments = mapAsanaComments(stories, emails, { 'user-2': 'grace@example.com' });
    expect(comments.map((c) => c.sourceId)).toEqual(['s0', 's2']);
    expect(comments[0]).toMatchObject({ authorEmail: 'ada@example.com', authorName: 'Ada' });
    expect(comments[1]).toMatchObject({ authorEmail: 'grace@example.com', authorName: 'Grace' });
  });

  it('falls back to a null email with the carried name', () => {
    const stories = [
      {
        gid: 's1',
        type: 'comment',
        text: 'hi',
        created_at: '2026-01-01T00:00:00.000Z',
        created_by: { gid: 'user-x', name: 'Hidden' },
      },
    ];
    const [comment] = mapAsanaComments(stories, new Map([['user-x', null]]), {});
    expect(comment).toMatchObject({ authorEmail: null, authorName: 'Hidden' });
  });
});

describe('asanaDependencyRelations', () => {
  it('maps a dependency to blocks, the dependency blocking the task', () => {
    expect(asanaDependencyRelations('x', ['d1', 'd2'])).toEqual([
      { kind: 'blocks', sourceIssueSourceId: 'd1', targetIssueSourceId: 'x' },
      { kind: 'blocks', sourceIssueSourceId: 'd2', targetIssueSourceId: 'x' },
    ]);
    expect(asanaDependencyRelations('x', ['x'])).toEqual([]);
  });
});

describe('mapAsanaAttachments', () => {
  it('dedupes filenames and derives the content type from the name', () => {
    const attachments = mapAsanaAttachments([
      { gid: 'a1', name: 'shot.png', resource_subtype: 'asana', size: 100 },
      { gid: 'a2', name: 'shot.png', resource_subtype: 'asana', size: 200 },
      { gid: 'a3', name: 'doc', resource_subtype: 'dropbox', size: null },
    ]);
    expect(attachments[0]).toMatchObject({ filename: 'shot.png', sizeBytes: 100 });
    expect(attachments[1]!.filename).toBe('shot (2).png');
    expect(attachments[2]).toMatchObject({ filename: 'doc', sizeBytes: 0 });
  });
});
