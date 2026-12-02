import type {
  CanonicalAttachment,
  CanonicalComment,
  CanonicalCustomField,
  CanonicalCustomFieldType,
  CanonicalCustomFieldValue,
  CanonicalCycle,
  CanonicalInitiative,
  CanonicalIssue,
  CanonicalIssueType,
  CanonicalLabel,
  CanonicalRelation,
  CanonicalState,
  CanonicalStateCategory,
  CanonicalWorklog,
} from './canonical';
import { contentTypeForFilename, uniqueFilenames } from './attachment-download';

// Pure mapping from Jira's REST shapes (cloud v3 / Data Center v2) to the canonical
// import shapes. No network, no @repo/db. Data Center answers descriptions and
// comments in Jira's own wiki markup; those pass through as written, which reads
// as markdown for the common cases.

export interface JiraUserRef {
  accountId?: string;
  key?: string;
  name?: string;
  emailAddress?: string;
  displayName?: string;
}

export interface JiraStatusNode {
  id: string;
  name: string;
  statusCategory?: { key: string };
}

export interface JiraIssueTypeNode {
  id: string;
  name: string;
  subtask?: boolean;
  hierarchyLevel?: number;
}

export interface JiraSprintNode {
  id: number;
  name: string;
  state?: string;
  startDate?: string;
  endDate?: string;
  goal?: string;
}

export interface JiraFieldMeta {
  id: string;
  name: string;
  custom?: boolean;
  schema?: { type?: string; custom?: string };
}

export interface JiraIssueLink {
  id: string;
  type: { name: string; inward: string; outward: string };
  inwardIssue?: { key: string };
  outwardIssue?: { key: string };
}

export interface JiraAttachmentMeta {
  id: string;
  filename: string;
  mimeType?: string;
  size?: number;
  content?: string;
}

// The subset of an issue payload the adapter asks for. Custom field values sit in
// the `customfield_*` keys of fields, so fields is loose on purpose.
export interface JiraIssueNode {
  id: string;
  key: string;
  fields: {
    summary?: string;
    description?: unknown;
    issuetype?: JiraIssueTypeNode;
    status?: JiraStatusNode;
    assignee?: JiraUserRef | null;
    reporter?: JiraUserRef | null;
    labels?: string[];
    priority?: { name?: string } | null;
    created?: string;
    updated?: string;
    duedate?: string | null;
    timeoriginalestimate?: number | null;
    parent?: { key: string } | null;
    attachment?: JiraAttachmentMeta[];
    issuelinks?: JiraIssueLink[];
    [custom: string]: unknown;
  };
}

export interface JiraCommentNode {
  id: string;
  body?: unknown;
  author?: JiraUserRef | null;
  created?: string;
}

export interface JiraWorklogNode {
  id: string;
  timeSpentSeconds?: number;
  started?: string;
  comment?: unknown;
  author?: JiraUserRef | null;
}

// One import job: a project key, whether its epics become initiatives, and the
// Jira users the importer matched with project members (accountId or user key ->
// member email) for the GDPR-hidden emails.
export interface JiraScope {
  jiraProjectKey: string;
  epicsAsInitiatives: boolean;
  memberEmails: Record<string, string>;
}

// --- ADF to markdown: the 80% subset (paragraphs, headings, lists, bold/italic/
// code/strike, links, mentions as text, code blocks, quotes, rules). Tables come
// out as pipe rows and media as their alt text.

export interface AdfNode {
  type: string;
  text?: string;
  attrs?: Record<string, unknown>;
  marks?: { type: string; attrs?: Record<string, unknown> }[];
  content?: AdfNode[];
}

function adfInline(nodes: AdfNode[] | undefined): string {
  return (nodes ?? []).map((node) => adfInlineNode(node)).join('');
}

function adfInlineNode(node: AdfNode): string {
  if (node.type === 'mention') {
    return String(node.attrs?.text ?? '');
  }
  if (node.type === 'emoji') return String(node.attrs?.shortName ?? '');
  if (node.type === 'inlineCard') {
    const url = String(node.attrs?.url ?? '');
    return url ? `[${url}](${url})` : '';
  }
  if (node.type === 'hardBreak') return '\n';
  if (node.type !== 'text' || typeof node.text !== 'string') return '';
  const marks = node.marks ?? [];
  if (marks.some((m) => m.type === 'code')) return `\`${node.text}\``;
  let text = node.text;
  if (marks.some((m) => m.type === 'strong')) text = `**${text}**`;
  if (marks.some((m) => m.type === 'em')) text = `*${text}*`;
  if (marks.some((m) => m.type === 'strike')) text = `~~${text}~~`;
  const link = marks.find((m) => m.type === 'link');
  if (link?.attrs?.href) text = `[${text}](${String(link.attrs.href)})`;
  return text;
}

// A list item's lines: the first carries the marker, the rest indent two spaces
// and so stay inside the item — which is also what makes a nested list render
// as nested.
function adfList(node: AdfNode, ordered: boolean): string {
  const lines: string[] = [];
  (node.content ?? []).forEach((item, index) => {
    const marker = ordered ? `${index + 1}. ` : '- ';
    const text = (item.content ?? [])
      .map((child) => adfBlock(child))
      .filter((b) => b.trim() !== '')
      .join('\n');
    text.split('\n').forEach((line, i) => {
      lines.push(i === 0 ? `${marker}${line}` : `  ${line}`);
    });
  });
  return lines.join('\n');
}

function adfBlock(node: AdfNode): string {
  switch (node.type) {
    case 'paragraph':
      return adfInline(node.content);
    case 'heading': {
      const level = Math.min(6, Math.max(1, Number(node.attrs?.level ?? 1)));
      return `${'#'.repeat(level)} ${adfInline(node.content)}`;
    }
    case 'bulletList':
      return adfList(node, false);
    case 'orderedList':
      return adfList(node, true);
    case 'listItem':
      return (node.content ?? []).map((child) => adfBlock(child)).join('\n');
    case 'codeBlock': {
      const language = String(node.attrs?.language ?? '');
      const body = (node.content ?? []).map((c) => c.text ?? '').join('');
      return `\`\`\`${language}\n${body}\n\`\`\``;
    }
    case 'blockquote':
      return (node.content ?? [])
        .map((child) => adfBlock(child))
        .join('\n\n')
        .split('\n')
        .map((line) => `> ${line}`)
        .join('\n');
    case 'rule':
      return '---';
    case 'mediaSingle':
    case 'media': {
      const media = node.type === 'media' ? node : (node.content ?? [])[0];
      return String(media?.attrs?.alt ?? '');
    }
    case 'table':
      return (node.content ?? [])
        .map((row) =>
          (row.content ?? [])
            .map((cell) =>
              (cell.content ?? [])
                .map((child) => adfBlock(child))
                .join(' ')
                .replace(/\|/g, '\\|'),
            )
            .join(' | '),
        )
        .join('\n');
    default:
      return (node.content ?? []).map((child) => adfBlock(child)).join('\n\n');
  }
}

// A document is its blocks separated by blank lines. A string (Data Center wiki
// markup) passes through as written.
export function adfToMarkdown(doc: unknown): string {
  if (doc == null) return '';
  if (typeof doc === 'string') return doc;
  if (typeof doc !== 'object' || Array.isArray(doc)) return '';
  const root = doc as AdfNode;
  return (root.content ?? [])
    .map((node) => adfBlock(node))
    .filter((b) => b.trim() !== '')
    .join('\n\n')
    .trim();
}

// Jira has three status categories. "new" is Jira's To Do: work accepted into the
// project but not started, which is itsaplan's unstarted. stateOverrides exists
// for the rest.
export function jiraStatusCategory(categoryKey: string): CanonicalStateCategory {
  switch (categoryKey) {
    case 'indeterminate':
      return 'started';
    case 'done':
      return 'completed';
    default:
      return 'unstarted';
  }
}

export function mapJiraStates(statuses: JiraStatusNode[]): CanonicalState[] {
  const seen = new Set<string>();
  return statuses.flatMap((s) => {
    if (seen.has(s.id)) return [];
    seen.add(s.id);
    return [
      {
        sourceId: s.id,
        name: s.name,
        category: jiraStatusCategory(s.statusCategory?.key ?? ''),
      },
    ];
  });
}

export function mapJiraIssueTypes(types: JiraIssueTypeNode[]): CanonicalIssueType[] {
  const seen = new Set<string>();
  return types.flatMap((t) => {
    if (seen.has(t.id)) return [];
    seen.add(t.id);
    return [{ sourceId: t.id, name: t.name }];
  });
}

// A label is its own name: Jira labels are strings on the issue, so the name is
// the only stable id they have.
export function mapJiraLabels(names: string[]): CanonicalLabel[] {
  return [...new Set(names)].map((name) => ({ sourceId: name, name }));
}

// Only a sprint with both dates becomes a cycle: CanonicalCycle requires them and
// Jira keeps future sprints undated. Issues in an undated sprint keep no cycle.
export function mapJiraSprints(sprints: JiraSprintNode[]): CanonicalCycle[] {
  const seen = new Set<number>();
  return sprints.flatMap((s) => {
    if (seen.has(s.id) || !s.startDate || !s.endDate) return [];
    seen.add(s.id);
    return [
      {
        sourceId: String(s.id),
        name: s.name,
        startDate: s.startDate.slice(0, 10),
        endDate: s.endDate.slice(0, 10),
        goal: s.goal || undefined,
      },
    ];
  });
}

// The sprint custom field value: an array of sprint objects on cloud, or of
// "com.atlassian.greenhopper.service.sprint.Sprint@...[id=4,...]" strings on
// Data Center. The last entry is the sprint the issue is in now.
export function jiraSprintId(raw: unknown): string | null {
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const last = raw[raw.length - 1];
  if (last && typeof last === 'object' && 'id' in (last as object)) {
    const id = Number((last as { id: unknown }).id);
    return Number.isFinite(id) ? String(id) : null;
  }
  if (typeof last === 'string') {
    const match = /\bid=(\d+)/.exec(last);
    return match ? match[1]! : null;
  }
  return null;
}

const CUSTOM_TYPE_MAP: [RegExp, CanonicalCustomFieldType][] = [
  [/textfield/i, 'text'],
  [/textarea/i, 'markdown'],
  [/customfieldtypes:url/i, 'url'],
  [/float|number/i, 'number'],
  [/datepicker/i, 'date'],
  [/datetime/i, 'datetime'],
  [/radiobuttons/i, 'select'],
  [/customfieldtypes:select/i, 'select'],
  [/multiselect|checkboxes/i, 'multi_select'],
  [/multiuserpicker/i, 'member'],
  [/userpicker/i, 'member'],
];

// Greenhopper's own fields are mapped elsewhere (sprint, epic link, story points)
// or have no home in the canonical model (epic name, rank). A multi-user picker
// is dropped too: a canonical member field holds one person.
const SKIP_CUSTOM =
  /greenhopper|pyxis|rank|epic|sprint|story-point|multiuserpicker|multiversion|multigrouppicker|cascadingselect|labels|versionpicker|grouppicker/i;

export function jiraCustomFieldType(
  schemaCustom: string | undefined,
): CanonicalCustomFieldType | null {
  if (!schemaCustom || SKIP_CUSTOM.test(schemaCustom)) return null;
  for (const [pattern, type] of CUSTOM_TYPE_MAP) {
    if (pattern.test(schemaCustom)) return type;
  }
  return null;
}

export function isSprintField(field: JiraFieldMeta): boolean {
  return !!field.schema?.custom && /gh-sprint/.test(field.schema.custom);
}

export function isEpicLinkField(field: JiraFieldMeta): boolean {
  return !!field.schema?.custom && /gh-epic-link/.test(field.schema.custom);
}

// Story points ship as a float field; there is no reliable schema custom across
// cloud and Data Center, so the name decides.
export function isStoryPointsField(field: JiraFieldMeta): boolean {
  return /^story point(s| estimate)?$/i.test(field.name.trim());
}

export interface JiraFieldIndex {
  sprintFieldId: string | null;
  epicLinkFieldId: string | null;
  storyPointsFieldId: string | null;
  customFields: CanonicalCustomField[];
}

export function indexJiraFields(
  fields: JiraFieldMeta[],
  selectOptions: Record<string, string[]> = {},
): JiraFieldIndex {
  const index: JiraFieldIndex = {
    sprintFieldId: null,
    epicLinkFieldId: null,
    storyPointsFieldId: null,
    customFields: [],
  };
  for (const field of fields) {
    if (!field.custom) continue;
    if (isSprintField(field)) {
      index.sprintFieldId ??= field.id;
      continue;
    }
    if (isEpicLinkField(field)) {
      index.epicLinkFieldId ??= field.id;
      continue;
    }
    if (isStoryPointsField(field)) {
      index.storyPointsFieldId ??= field.id;
      continue;
    }
    const fieldType = jiraCustomFieldType(field.schema?.custom);
    if (!fieldType) continue;
    index.customFields.push({
      sourceId: field.id,
      name: field.name,
      fieldType,
      options:
        fieldType === 'select' || fieldType === 'multi_select'
          ? (selectOptions[field.id] ?? [])
          : [],
    });
  }
  return index;
}

function jiraUserKey(user: JiraUserRef): string | null {
  return user.accountId ?? user.key ?? user.name ?? null;
}

// The manual match wins over a visible email: the importer's choice is explicit,
// the email Jira shows may be a stale one.
export function jiraUserEmail(
  user: JiraUserRef | null | undefined,
  memberEmails: Record<string, string>,
): string | null {
  if (!user) return null;
  const key = jiraUserKey(user);
  if (key && memberEmails[key]) return memberEmails[key]!;
  return user.emailAddress || null;
}

function jiraUserName(user: JiraUserRef | null | undefined): string {
  return user?.displayName || user?.name || 'Jira';
}

// Highest..Lowest onto itsaplan's words, the same vocabulary Linear maps to.
const PRIORITIES: Record<string, string> = {
  highest: 'urgent',
  high: 'high',
  medium: 'medium',
  low: 'low',
  lowest: 'low',
};

export function jiraPriority(name: string | undefined | null): string | null {
  return name ? (PRIORITIES[name.toLowerCase()] ?? null) : null;
}

// The numeric part of PROJ-123: Rewrite resolves "PROJ-123" mentions through it.
export function jiraSequenceId(key: string): number {
  const match = /(\d+)$/.exec(key);
  return match ? Number(match[1]) : 0;
}

// The issue types whose issues become initiatives when the job treats epics as
// initiatives: hierarchy level 1 and up on cloud, the plain "Epic" anywhere.
export function jiraEpicTypeIds(types: JiraIssueTypeNode[]): Set<string> {
  return new Set(
    types
      .filter(
        (t) => (t.hierarchyLevel ?? 0) >= 1 || (!t.subtask && t.name.toLowerCase() === 'epic'),
      )
      .map((t) => t.id),
  );
}

function customFieldValue(
  raw: unknown,
  fieldType: CanonicalCustomFieldType,
  memberEmails: Record<string, string>,
): string | number | boolean | string[] | null {
  if (raw == null) return null;
  switch (fieldType) {
    case 'text':
    case 'markdown':
    case 'url':
      return typeof raw === 'string' && raw.trim() !== '' ? raw : null;
    case 'number':
      return typeof raw === 'number' && Number.isFinite(raw) ? raw : null;
    case 'date':
    case 'datetime':
      return typeof raw === 'string' && raw.trim() !== '' ? raw : null;
    case 'select': {
      if (raw && typeof raw === 'object' && 'value' in raw) {
        const value = (raw as { value: unknown }).value;
        return typeof value === 'string' && value !== '' ? value : null;
      }
      return null;
    }
    case 'multi_select': {
      if (!Array.isArray(raw)) return null;
      const values = raw.flatMap((entry) => {
        const value =
          entry && typeof entry === 'object' ? (entry as { value?: unknown }).value : null;
        return typeof value === 'string' && value !== '' ? [value] : [];
      });
      return values.length > 0 ? values : null;
    }
    case 'member':
      return jiraUserEmail(raw as JiraUserRef, memberEmails);
    default:
      return null;
  }
}

export function mapJiraCustomFieldValues(
  issue: JiraIssueNode,
  index: JiraFieldIndex,
  memberEmails: Record<string, string>,
): CanonicalCustomFieldValue[] {
  const fieldType = new Map(index.customFields.map((f) => [f.sourceId, f.fieldType]));
  return index.customFields.flatMap((field) => {
    const value = customFieldValue(
      issue.fields[field.sourceId],
      fieldType.get(field.sourceId)!,
      memberEmails,
    );
    return value === null ? [] : [{ fieldSourceId: field.sourceId, value }];
  });
}

// Where an issue hangs: a subtask's parent is a plain parent issue; any other
// parented issue sits under an epic, which is the initiative (or the parent when
// epics import as ordinary issues). Data Center names the epic through its epic
// link custom field instead.
export function jiraIssueParenting(
  issue: JiraIssueNode,
  scope: JiraScope,
  epicLinkFieldId: string | null,
): { parentSourceId: string | null; initiativeSourceId: string | null } {
  const parentKey = issue.fields.parent?.key ?? null;
  const linked =
    epicLinkFieldId && typeof issue.fields[epicLinkFieldId] === 'string'
      ? (issue.fields[epicLinkFieldId] as string)
      : null;
  const epicKey = linked || (parentKey && !issue.fields.issuetype?.subtask ? parentKey : null);
  if (epicKey) {
    return scope.epicsAsInitiatives
      ? { parentSourceId: null, initiativeSourceId: epicKey }
      : { parentSourceId: epicKey, initiativeSourceId: null };
  }
  return { parentSourceId: parentKey, initiativeSourceId: null };
}

function jiraIssueDescription(issue: JiraIssueNode, webBaseUrl: string): string {
  const parts: string[] = [];
  const body = adfToMarkdown(issue.fields.description).trim();
  if (body) parts.push(body);
  parts.push(`Imported from Jira: ${webBaseUrl}/browse/${issue.key}`);
  return parts.join('\n\n');
}

export function mapJiraIssue(
  issue: JiraIssueNode,
  scope: JiraScope,
  index: JiraFieldIndex,
  webBaseUrl: string,
): CanonicalIssue {
  const parenting = jiraIssueParenting(issue, scope, index.epicLinkFieldId);
  const estimateSeconds = issue.fields.timeoriginalestimate;
  const storyPoints = index.storyPointsFieldId ? issue.fields[index.storyPointsFieldId] : null;
  return {
    sourceId: issue.key,
    sequenceId: jiraSequenceId(issue.key),
    title: issue.fields.summary ?? issue.key,
    descriptionMarkdown: jiraIssueDescription(issue, webBaseUrl),
    stateSourceId: issue.fields.status?.id ?? '',
    typeSourceId: issue.fields.issuetype?.id ?? null,
    initiativeSourceId: parenting.initiativeSourceId,
    assigneeEmail: jiraUserEmail(issue.fields.assignee, scope.memberEmails),
    // Jira's watcher list is one more request per issue and holds the same
    // GDPR-hidden users; the import does not read it.
    watcherEmails: [],
    labelSourceIds: issue.fields.labels ?? [],
    cycleSourceId: index.sprintFieldId ? jiraSprintId(issue.fields[index.sprintFieldId]) : null,
    parentSourceId: parenting.parentSourceId,
    priority: jiraPriority(issue.fields.priority?.name),
    startDate: null,
    dueDate: issue.fields.duedate || null,
    estimatePoints:
      typeof storyPoints === 'number' && Number.isFinite(storyPoints) ? storyPoints : null,
    estimateMinutes:
      typeof estimateSeconds === 'number' && estimateSeconds > 0
        ? Math.round(estimateSeconds / 60)
        : null,
    customFields: mapJiraCustomFieldValues(issue, index, scope.memberEmails),
    createdAt: issue.fields.created ?? '',
    updatedAt: issue.fields.updated ?? '',
    archivedAt: null,
  };
}

// An epic is an initiative: done is completed, in flight active, untouched planned.
export function mapJiraEpicToInitiative(
  issue: JiraIssueNode,
  scope: JiraScope,
  webBaseUrl: string,
): CanonicalInitiative {
  const category = issue.fields.status?.statusCategory?.key ?? '';
  const status =
    category === 'done' ? 'completed' : category === 'indeterminate' ? 'active' : 'planned';
  return {
    sourceId: issue.key,
    title: issue.fields.summary ?? issue.key,
    descriptionMarkdown: jiraIssueDescription(issue, webBaseUrl),
    status,
    ownerEmail: jiraUserEmail(issue.fields.reporter ?? issue.fields.assignee, scope.memberEmails),
    priority: jiraPriority(issue.fields.priority?.name),
    startDate: null,
    targetDate: issue.fields.duedate || null,
    labelSourceIds: issue.fields.labels ?? [],
    createdAt: issue.fields.created ?? '',
    updatedAt: issue.fields.updated ?? '',
  };
}

// Oldest first, the order the Create phase writes comments in. Jira comments are
// flat; there is nothing to reply to.
export function mapJiraComments(
  nodes: JiraCommentNode[],
  memberEmails: Record<string, string>,
): CanonicalComment[] {
  return [...nodes]
    .sort((a, b) => Date.parse(a.created ?? '') - Date.parse(b.created ?? ''))
    .map((c) => ({
      sourceId: c.id,
      authorEmail: jiraUserEmail(c.author, memberEmails),
      authorName: jiraUserName(c.author),
      bodyMarkdown: adfToMarkdown(c.body),
      createdAt: c.created ?? '',
      replyToSourceId: null,
    }));
}

export function mapJiraWorklogs(
  nodes: JiraWorklogNode[],
  memberEmails: Record<string, string>,
): CanonicalWorklog[] {
  return nodes.flatMap((w) => {
    const seconds = w.timeSpentSeconds ?? 0;
    if (seconds <= 0 || !w.started) return [];
    const note = adfToMarkdown(w.comment).trim();
    return [
      {
        sourceId: w.id,
        authorEmail: jiraUserEmail(w.author, memberEmails),
        minutes: Math.round(seconds / 60),
        spentOn: w.started.slice(0, 10),
        note: note || null,
      },
    ];
  });
}

// Only the outward end of a link is reported: the same link seen from the inward
// issue is the one relation again, and the Link phase would write it twice. A
// link whose outward end lives outside the imported project is not imported.
const RELATION_KIND_MAP: Record<string, CanonicalRelation['kind']> = {
  blocks: 'blocks',
  duplicates: 'duplicates',
};

export function mapJiraRelations(
  issueSourceId: string,
  links: JiraIssueLink[],
): CanonicalRelation[] {
  return links.flatMap((link) => {
    if (!link.outwardIssue) return [];
    const kind = RELATION_KIND_MAP[link.type.outward.toLowerCase()] ?? 'relates';
    return [
      {
        kind,
        sourceIssueSourceId: issueSourceId,
        targetIssueSourceId: link.outwardIssue.key,
      },
    ];
  });
}

export function mapJiraAttachments(attachments: JiraAttachmentMeta[]): CanonicalAttachment[] {
  const names = uniqueFilenames(attachments.map((a) => a.filename.trim() || 'file'));
  return attachments.map((a, i) => ({
    sourceId: a.id,
    filename: names[i]!,
    contentType: a.mimeType || contentTypeForFilename(names[i]!),
    sizeBytes: a.size ?? 0,
  }));
}
