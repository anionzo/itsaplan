import { describe, it, expect } from 'bun:test';
import {
  adfToMarkdown,
  indexJiraFields,
  jiraEpicTypeIds,
  jiraIssueParenting,
  jiraPriority,
  jiraSequenceId,
  jiraSprintId,
  jiraStatusCategory,
  jiraUserEmail,
  mapJiraAttachments,
  mapJiraComments,
  mapJiraCustomFieldValues,
  mapJiraEpicToInitiative,
  mapJiraIssue,
  mapJiraLabels,
  mapJiraRelations,
  mapJiraSprints,
  mapJiraStates,
  mapJiraWorklogs,
  type JiraIssueNode,
  type JiraScope,
} from '../../jira-mapping';

const SCOPE: JiraScope = {
  jiraProjectKey: 'PROJ',
  epicsAsInitiatives: true,
  memberEmails: { 'acc-1': 'ada@example.test' },
};

function text(value: string, marks: object[] = []) {
  return { type: 'text', text: value, ...(marks.length ? { marks } : {}) };
}

function paragraph(...content: object[]) {
  return { type: 'paragraph', content };
}

function adf(...content: object[]) {
  return { type: 'doc', version: 1, content };
}

describe('adfToMarkdown', () => {
  it('renders paragraphs, headings and inline marks', () => {
    const doc = adf(
      { type: 'heading', attrs: { level: 2 }, content: [text('Title')] },
      paragraph(
        text('plain '),
        text('bold', [{ type: 'strong' }]),
        text(' '),
        text('ital', [{ type: 'em' }]),
        text(' '),
        text('struck', [{ type: 'strike' }]),
        text(' '),
        text('code', [{ type: 'code' }]),
      ),
    );
    expect(adfToMarkdown(doc)).toBe('## Title\n\nplain **bold** *ital* ~~struck~~ `code`');
  });

  it('renders links, mentions and emoji', () => {
    const doc = adf(
      paragraph(
        text('click', [{ type: 'link', attrs: { href: 'https://x.test' } }]),
        { type: 'mention', attrs: { text: '@Ada' } },
        { type: 'emoji', attrs: { shortName: ':smile:' } },
      ),
    );
    expect(adfToMarkdown(doc)).toBe('[click](https://x.test)@Ada:smile:');
  });

  it('renders bullet and ordered lists with nesting', () => {
    const doc = adf({
      type: 'bulletList',
      content: [
        {
          type: 'listItem',
          content: [
            paragraph(text('one')),
            {
              type: 'bulletList',
              content: [{ type: 'listItem', content: [paragraph(text('nested'))] }],
            },
          ],
        },
        { type: 'listItem', content: [paragraph(text('two'))] },
      ],
    });
    expect(adfToMarkdown(doc)).toBe('- one\n  - nested\n- two');
    const ordered = adf({
      type: 'orderedList',
      content: [
        { type: 'listItem', content: [paragraph(text('first'))] },
        { type: 'listItem', content: [paragraph(text('second'))] },
      ],
    });
    expect(adfToMarkdown(ordered)).toBe('1. first\n2. second');
  });

  it('renders code blocks, quotes and rules', () => {
    const doc = adf(
      { type: 'codeBlock', attrs: { language: 'ts' }, content: [text('const x = 1;')] },
      { type: 'blockquote', content: [paragraph(text('quoted'))] },
      { type: 'rule' },
    );
    expect(adfToMarkdown(doc)).toBe('```ts\nconst x = 1;\n```\n\n> quoted\n\n---');
  });

  it('passes a Data Center string through and empties what it cannot read', () => {
    expect(adfToMarkdown('wiki *markup*')).toBe('wiki *markup*');
    expect(adfToMarkdown(null)).toBe('');
    expect(adfToMarkdown(undefined)).toBe('');
    expect(adfToMarkdown(42)).toBe('');
  });
});

describe('jiraStatusCategory', () => {
  it('maps the three Jira categories', () => {
    expect(jiraStatusCategory('new')).toBe('unstarted');
    expect(jiraStatusCategory('indeterminate')).toBe('started');
    expect(jiraStatusCategory('done')).toBe('completed');
    expect(jiraStatusCategory('unknown')).toBe('unstarted');
  });
});

describe('mapJiraStates', () => {
  it('dedupes statuses shared across issue types', () => {
    const statuses = [
      { id: '1', name: 'To Do', statusCategory: { key: 'new' } },
      { id: '1', name: 'To Do', statusCategory: { key: 'new' } },
      { id: '2', name: 'Done', statusCategory: { key: 'done' } },
    ];
    expect(mapJiraStates(statuses)).toEqual([
      { sourceId: '1', name: 'To Do', category: 'unstarted' },
      { sourceId: '2', name: 'Done', category: 'completed' },
    ]);
  });
});

describe('jiraEpicTypeIds', () => {
  it('picks hierarchy level 1+ and the plain Epic, never a subtask', () => {
    const ids = jiraEpicTypeIds([
      { id: '1', name: 'Epic', hierarchyLevel: 1 },
      { id: '2', name: 'Story', hierarchyLevel: 0 },
      { id: '3', name: 'Epic', subtask: true },
      { id: '4', name: 'Epic' },
    ]);
    expect([...ids].sort()).toEqual(['1', '4']);
  });
});

function issue(overrides: Partial<JiraIssueNode['fields']> = {}, key = 'PROJ-123'): JiraIssueNode {
  return {
    id: '10001',
    key,
    fields: {
      summary: 'A thing',
      issuetype: { id: '2', name: 'Story' },
      status: { id: '1', name: 'To Do', statusCategory: { key: 'new' } },
      created: '2026-01-01T10:00:00.000+0000',
      updated: '2026-01-02T10:00:00.000+0000',
      ...overrides,
    },
  };
}

const EMPTY_INDEX = indexJiraFields([]);

describe('mapJiraIssue', () => {
  it('maps the core fields and the import footer', () => {
    const mapped = mapJiraIssue(
      issue({
        labels: ['bug'],
        priority: { name: 'High' },
        duedate: '2026-03-01',
        timeoriginalestimate: 7200,
      }),
      SCOPE,
      EMPTY_INDEX,
      'https://jira.example.test',
    );
    expect(mapped).toMatchObject({
      sourceId: 'PROJ-123',
      sequenceId: 123,
      title: 'A thing',
      stateSourceId: '1',
      typeSourceId: '2',
      labelSourceIds: ['bug'],
      priority: 'high',
      dueDate: '2026-03-01',
      estimateMinutes: 120,
    });
    expect(mapped.descriptionMarkdown).toBe(
      'Imported from Jira: https://jira.example.test/browse/PROJ-123',
    );
  });

  it('converts an ADF description', () => {
    const mapped = mapJiraIssue(
      issue({ description: adf(paragraph(text('hello'))) }),
      SCOPE,
      EMPTY_INDEX,
      'https://jira.example.test',
    );
    expect(mapped.descriptionMarkdown).toBe(
      'hello\n\nImported from Jira: https://jira.example.test/browse/PROJ-123',
    );
  });

  it('matches the assignee through memberEmails before a visible email', () => {
    const mapped = mapJiraIssue(
      issue({ assignee: { accountId: 'acc-1', emailAddress: 'stale@example.test' } }),
      SCOPE,
      EMPTY_INDEX,
      'https://x',
    );
    expect(mapped.assigneeEmail).toBe('ada@example.test');
    const visible = mapJiraIssue(
      issue({ assignee: { accountId: 'acc-2', emailAddress: 'sam@example.test' } }),
      SCOPE,
      EMPTY_INDEX,
      'https://x',
    );
    expect(visible.assigneeEmail).toBe('sam@example.test');
    const hidden = mapJiraIssue(
      issue({ assignee: { accountId: 'acc-2' } }),
      SCOPE,
      EMPTY_INDEX,
      'https://x',
    );
    expect(hidden.assigneeEmail).toBeNull();
  });

  it('reads story points and sprint from the custom fields', () => {
    const index = indexJiraFields([
      {
        id: 'customfield_10020',
        name: 'Sprint',
        custom: true,
        schema: { custom: 'com.pyxis.greenhopper.jira:gh-sprint' },
      },
      {
        id: 'customfield_10026',
        name: 'Story Points',
        custom: true,
        schema: { custom: 'com.atlassian.jira.plugin.system.customfieldtypes:float' },
      },
    ]);
    const mapped = mapJiraIssue(
      issue({
        customfield_10020: [{ id: 42, name: 'Sprint 1' }],
        customfield_10026: 5,
      }),
      SCOPE,
      index,
      'https://x',
    );
    expect(mapped.cycleSourceId).toBe('42');
    expect(mapped.estimatePoints).toBe(5);
  });
});

describe('jiraIssueParenting', () => {
  it('hangs a subtask under its parent', () => {
    const sub = issue({
      issuetype: { id: '5', name: 'Sub-task', subtask: true },
      parent: { key: 'PROJ-1' },
    });
    expect(jiraIssueParenting(sub, SCOPE, null)).toEqual({
      parentSourceId: 'PROJ-1',
      initiativeSourceId: null,
    });
  });

  it('hangs an epic child under the initiative, or the parent when epics import flat', () => {
    const child = issue({ parent: { key: 'PROJ-7' } });
    expect(jiraIssueParenting(child, SCOPE, null)).toEqual({
      parentSourceId: null,
      initiativeSourceId: 'PROJ-7',
    });
    expect(jiraIssueParenting(child, { ...SCOPE, epicsAsInitiatives: false }, null)).toEqual({
      parentSourceId: 'PROJ-7',
      initiativeSourceId: null,
    });
  });

  it('reads the epic link custom field of Data Center', () => {
    const child = issue({ customfield_10014: 'PROJ-7' });
    expect(jiraIssueParenting(child, SCOPE, 'customfield_10014')).toEqual({
      parentSourceId: null,
      initiativeSourceId: 'PROJ-7',
    });
  });
});

describe('jiraSprintId', () => {
  it('reads the last sprint of either form', () => {
    expect(jiraSprintId([{ id: 3 }, { id: 7 }])).toBe('7');
    expect(
      jiraSprintId(['com.atlassian.greenhopper.service.sprint.Sprint@abc[id=9,state=CLOSED]']),
    ).toBe('9');
    expect(jiraSprintId([])).toBeNull();
    expect(jiraSprintId(null)).toBeNull();
  });
});

describe('mapJiraSprints', () => {
  it('keeps only dated sprints, deduped', () => {
    expect(
      mapJiraSprints([
        {
          id: 1,
          name: 'S1',
          startDate: '2026-01-05T00:00:00.000Z',
          endDate: '2026-01-19T00:00:00.000Z',
          goal: 'ship',
        },
        {
          id: 1,
          name: 'S1',
          startDate: '2026-01-05T00:00:00.000Z',
          endDate: '2026-01-19T00:00:00.000Z',
        },
        { id: 2, name: 'S2' },
      ]),
    ).toEqual([
      { sourceId: '1', name: 'S1', startDate: '2026-01-05', endDate: '2026-01-19', goal: 'ship' },
    ]);
  });
});

describe('mapJiraRelations', () => {
  const link = (outward: string, key: string, direction: 'out' | 'in') => ({
    id: '1',
    type: { name: 'x', inward: 'in', outward },
    ...(direction === 'out' ? { outwardIssue: { key } } : { inwardIssue: { key } }),
  });

  it('maps outward links and drops the inward copy', () => {
    expect(
      mapJiraRelations('PROJ-1', [
        link('blocks', 'PROJ-2', 'out'),
        link('duplicates', 'PROJ-3', 'out'),
        link('relates', 'PROJ-4', 'out'),
        link('blocks', 'PROJ-5', 'in'),
      ]),
    ).toEqual([
      { kind: 'blocks', sourceIssueSourceId: 'PROJ-1', targetIssueSourceId: 'PROJ-2' },
      { kind: 'duplicates', sourceIssueSourceId: 'PROJ-1', targetIssueSourceId: 'PROJ-3' },
      { kind: 'relates', sourceIssueSourceId: 'PROJ-1', targetIssueSourceId: 'PROJ-4' },
    ]);
  });
});

describe('mapJiraComments', () => {
  it('orders oldest first and converts ADF bodies', () => {
    const comments = [
      {
        id: '2',
        created: '2026-01-02T00:00:00.000Z',
        author: { accountId: 'acc-9', displayName: 'Sam' },
        body: adf(paragraph(text('second'))),
      },
      {
        id: '1',
        created: '2026-01-01T00:00:00.000Z',
        author: { accountId: 'acc-1', displayName: 'Ada' },
        body: adf(paragraph(text('first'))),
      },
    ];
    expect(mapJiraComments(comments, SCOPE.memberEmails)).toEqual([
      {
        sourceId: '1',
        authorEmail: 'ada@example.test',
        authorName: 'Ada',
        bodyMarkdown: 'first',
        createdAt: '2026-01-01T00:00:00.000Z',
        replyToSourceId: null,
      },
      {
        sourceId: '2',
        authorEmail: null,
        authorName: 'Sam',
        bodyMarkdown: 'second',
        createdAt: '2026-01-02T00:00:00.000Z',
        replyToSourceId: null,
      },
    ]);
  });
});

describe('mapJiraWorklogs', () => {
  it('converts seconds to minutes and drops the useless entries', () => {
    expect(
      mapJiraWorklogs(
        [
          {
            id: 'w1',
            timeSpentSeconds: 3600,
            started: '2026-01-05T09:00:00.000+0000',
            author: { accountId: 'acc-1' },
            comment: adf(paragraph(text('did work'))),
          },
          { id: 'w2', timeSpentSeconds: 0, started: '2026-01-05T09:00:00.000Z' },
        ],
        SCOPE.memberEmails,
      ),
    ).toEqual([
      {
        sourceId: 'w1',
        authorEmail: 'ada@example.test',
        minutes: 60,
        spentOn: '2026-01-05',
        note: 'did work',
      },
    ]);
  });
});

describe('mapJiraEpicToInitiative', () => {
  it('maps an epic onto the initiative shape', () => {
    const epic = issue(
      {
        status: { id: '3', name: 'In Progress', statusCategory: { key: 'indeterminate' } },
        reporter: { accountId: 'acc-1' },
        priority: { name: 'Highest' },
        duedate: '2026-06-01',
        labels: ['q1'],
      },
      'PROJ-7',
    );
    expect(mapJiraEpicToInitiative(epic, SCOPE, 'https://x')).toMatchObject({
      sourceId: 'PROJ-7',
      title: 'A thing',
      status: 'active',
      ownerEmail: 'ada@example.test',
      priority: 'urgent',
      targetDate: '2026-06-01',
      labelSourceIds: ['q1'],
    });
  });
});

describe('custom fields', () => {
  const fields = [
    {
      id: 'customfield_1',
      name: 'Notes',
      custom: true,
      schema: { custom: 'com.atlassian.jira.plugin.system.customfieldtypes:textfield' },
    },
    {
      id: 'customfield_2',
      name: 'Score',
      custom: true,
      schema: { custom: 'com.atlassian.jira.plugin.system.customfieldtypes:float' },
    },
    {
      id: 'customfield_3',
      name: 'Color',
      custom: true,
      schema: { custom: 'com.atlassian.jira.plugin.system.customfieldtypes:select' },
    },
    {
      id: 'customfield_4',
      name: 'Tags',
      custom: true,
      schema: { custom: 'com.atlassian.jira.plugin.system.customfieldtypes:multiselect' },
    },
    {
      id: 'customfield_5',
      name: 'Owner',
      custom: true,
      schema: { custom: 'com.atlassian.jira.plugin.system.customfieldtypes:userpicker' },
    },
    {
      id: 'customfield_6',
      name: 'Sprint',
      custom: true,
      schema: { custom: 'com.pyxis.greenhopper.jira:gh-sprint' },
    },
  ];

  it('indexes the mappable types and skips greenhopper fields', () => {
    const index = indexJiraFields(fields, { customfield_3: ['red', 'blue'] });
    expect(index.sprintFieldId).toBe('customfield_6');
    expect(index.customFields.map((f) => [f.sourceId, f.fieldType])).toEqual([
      ['customfield_1', 'text'],
      ['customfield_2', 'number'],
      ['customfield_3', 'select'],
      ['customfield_4', 'multi_select'],
      ['customfield_5', 'member'],
    ]);
    expect(index.customFields.find((f) => f.sourceId === 'customfield_3')!.options).toEqual([
      'red',
      'blue',
    ]);
  });

  it('reads the values of one issue', () => {
    const index = indexJiraFields(fields, { customfield_3: ['red'] });
    const values = mapJiraCustomFieldValues(
      issue({
        customfield_1: 'note text',
        customfield_2: 3.5,
        customfield_3: { value: 'red' },
        customfield_4: [{ value: 'a' }, { value: 'b' }],
        customfield_5: { accountId: 'acc-1' },
      }),
      index,
      SCOPE.memberEmails,
    );
    expect(values).toEqual([
      { fieldSourceId: 'customfield_1', value: 'note text' },
      { fieldSourceId: 'customfield_2', value: 3.5 },
      { fieldSourceId: 'customfield_3', value: 'red' },
      { fieldSourceId: 'customfield_4', value: ['a', 'b'] },
      { fieldSourceId: 'customfield_5', value: 'ada@example.test' },
    ]);
  });
});

describe('small helpers', () => {
  it('reads the sequence number, priority and label shape', () => {
    expect(jiraSequenceId('PROJ-123')).toBe(123);
    expect(jiraPriority('Highest')).toBe('urgent');
    expect(jiraPriority('Lowest')).toBe('low');
    expect(jiraPriority('Weird')).toBeNull();
    expect(mapJiraLabels(['a', 'a', 'b'])).toEqual([
      { sourceId: 'a', name: 'a' },
      { sourceId: 'b', name: 'b' },
    ]);
  });

  it('matches a Data Center user by key', () => {
    expect(jiraUserEmail({ key: 'acc-1', emailAddress: 'x@y' }, SCOPE.memberEmails)).toBe(
      'ada@example.test',
    );
    expect(jiraUserEmail(null, SCOPE.memberEmails)).toBeNull();
  });

  it('uniquifies attachment names', () => {
    const attachments = mapJiraAttachments([
      { id: '1', filename: 'a.png', mimeType: 'image/png', size: 10 },
      { id: '2', filename: 'a.png', size: 5 },
    ]);
    expect(attachments.map((a) => a.filename)).toEqual(['a.png', 'a (2).png']);
    expect(attachments[1]!.contentType).toBe('image/png');
  });
});
