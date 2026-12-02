import type {
  CanonicalAttachment,
  CanonicalComment,
  CanonicalCustomField,
  CanonicalCustomFieldType,
  CanonicalCustomFieldValue,
  CanonicalInitiative,
  CanonicalIssue,
  CanonicalLabel,
  CanonicalState,
  CanonicalStateCategory,
} from './canonical';
import { contentTypeForFilename, uniqueFilenames } from './attachment-download';

// Pure mapping from Asana's REST shapes (the fields asana-adapter.ts asks for) to
// the canonical import shapes. No network, no @repo/db.

export interface AsanaSection {
  gid: string;
  name: string;
  created_at?: string;
}

export interface AsanaTag {
  gid: string;
  name: string;
  color?: string | null;
}

export interface AsanaUserRef {
  gid: string;
  name?: string;
}

export interface AsanaEnumOption {
  gid: string;
  name: string;
  enabled?: boolean;
}

// The custom field definition inside a project's custom field settings.
// resource_subtype is Asana's type name: text, number, enum, multi_enum, date,
// people, formula and a few more.
export interface AsanaCustomFieldDef {
  gid: string;
  name: string;
  resource_subtype: string;
  enum_options?: AsanaEnumOption[];
}

// A custom field value as it sits on a task. Only one of the *_value fields is
// set, by the field's type.
export interface AsanaCustomFieldValueShape {
  gid: string;
  type?: string;
  text_value?: string | null;
  number_value?: number | null;
  enum_value?: { gid: string; name: string } | null;
  multi_enum_values?: { gid: string; name: string }[] | null;
  date_value?: { date?: string | null; date_time?: string | null } | null;
}

export interface AsanaMembership {
  project?: { gid: string } | null;
  section?: { gid: string } | null;
}

export interface AsanaTask {
  gid: string;
  name: string;
  notes?: string | null;
  completed: boolean;
  completed_at?: string | null;
  created_at: string;
  modified_at: string;
  due_on?: string | null;
  start_on?: string | null;
  permalink_url?: string | null;
  num_subtasks?: number;
  assignee?: AsanaUserRef | null;
  followers?: AsanaUserRef[];
  tags?: AsanaTag[];
  memberships?: AsanaMembership[];
  parent?: { gid: string } | null;
  custom_fields?: AsanaCustomFieldValueShape[];
}

export interface AsanaStory {
  gid: string;
  type: string;
  text?: string | null;
  created_at: string;
  created_by?: AsanaUserRef | null;
}

export interface AsanaAttachment {
  gid: string;
  name: string;
  resource_subtype?: string;
  size?: number | null;
}

// One import job: a project, whether its sections become labels or initiatives,
// and the manual gid -> member email fallback the user matched at creation time.
export interface AsanaScope {
  projectGid: string;
  sectionsAs: 'labels' | 'initiatives';
  memberEmails: Record<string, string>;
}

// Asana has no task status of its own: a task is completed or it is not, and the
// project's sections are the board columns. The states are therefore one per
// section (category guessed from the name, the stateOverrides of the job config
// can change it), plus two synthetic states that always exist: a completed task
// goes to 'asana:completed' whatever section it sits in, and an incomplete task
// with no section membership in the imported project goes to 'asana:no-section'.
export const ASANA_COMPLETED_STATE_ID = 'asana:completed';
export const ASANA_NO_SECTION_STATE_ID = 'asana:no-section';

// Same name heuristic as trelloListCategory in trello-mapping.ts.
export function asanaSectionCategory(name: string): CanonicalStateCategory {
  if (/\b(done|completed?|finished|closed|shipped|released)\b/i.test(name)) return 'completed';
  if (/\b(doing|in progress|wip|review|testing|qa)\b/i.test(name)) return 'started';
  if (/\b(backlog|ideas?|icebox|someday)\b/i.test(name)) return 'backlog';
  return 'unstarted';
}

export function mapAsanaStates(sections: AsanaSection[]): CanonicalState[] {
  return [
    ...sections.map((s) => ({
      sourceId: s.gid,
      name: s.name,
      category: asanaSectionCategory(s.name),
    })),
    { sourceId: ASANA_COMPLETED_STATE_ID, name: 'Completed', category: 'completed' },
    { sourceId: ASANA_NO_SECTION_STATE_ID, name: 'No section', category: 'unstarted' },
  ];
}

// Tags become labels either way; sections become labels only in 'labels' mode
// (in 'initiatives' mode they are initiatives instead, never both), and the
// caller appends asanaSectionLabels then. Asana tag colors are named
// ("red", "light-blue") rather than hex; they are dropped rather than guessed.
export function mapAsanaLabels(tags: AsanaTag[]): CanonicalLabel[] {
  return tags.map((t) => ({ sourceId: t.gid, name: t.name }));
}

export function asanaSectionLabels(sections: AsanaSection[]): CanonicalLabel[] {
  return sections.map((s) => ({ sourceId: s.gid, name: s.name }));
}

// A section has no status, owner, dates or description of its own; the initiative
// is a plain grouping named after it. Sections carry no created_at in every API
// response shape, so the adapter passes a fallback timestamp (the reader's own
// construction time) for one that lacks it.
export function mapAsanaInitiatives(
  sections: AsanaSection[],
  fallbackTimestamp: string,
): CanonicalInitiative[] {
  return sections.map((s) => ({
    sourceId: s.gid,
    title: s.name,
    descriptionMarkdown: '',
    status: 'active',
    ownerEmail: null,
    priority: null,
    startDate: null,
    targetDate: null,
    labelSourceIds: [],
    createdAt: s.created_at ?? fallbackTimestamp,
    updatedAt: s.created_at ?? fallbackTimestamp,
  }));
}

const FIELD_TYPES: Record<string, CanonicalCustomFieldType> = {
  text: 'text',
  number: 'number',
  enum: 'select',
  multi_enum: 'multi_select',
  date: 'date',
};

// Types with no canonical equivalent (people, formula, and the rollup/progress
// kinds) are skipped: there is nothing sensible to write their values into.
export function mapAsanaCustomFields(defs: AsanaCustomFieldDef[]): CanonicalCustomField[] {
  return defs.flatMap((d) => {
    const fieldType = FIELD_TYPES[d.resource_subtype];
    if (!fieldType) return [];
    const options =
      fieldType === 'select' || fieldType === 'multi_select'
        ? (d.enum_options ?? []).filter((o) => o.enabled !== false).map((o) => o.name)
        : [];
    return [{ sourceId: d.gid, name: d.name, fieldType, options }];
  });
}

function customFieldValue(
  def: AsanaCustomFieldDef,
  value: AsanaCustomFieldValueShape,
): string | number | string[] | null {
  switch (def.resource_subtype) {
    case 'text':
      return value.text_value ?? null;
    case 'number':
      return typeof value.number_value === 'number' ? value.number_value : null;
    case 'enum':
      return value.enum_value?.name ?? null;
    case 'multi_enum': {
      const names = (value.multi_enum_values ?? []).map((v) => v.name);
      return names.length > 0 ? names : null;
    }
    case 'date': {
      // A canonical 'date' value is 'YYYY-MM-DD'; an Asana date_value carries a
      // date or a date_time, never both.
      const raw = value.date_value?.date ?? value.date_value?.date_time?.slice(0, 10);
      return raw ?? null;
    }
    default:
      return null;
  }
}

export function mapAsanaCustomFieldValues(
  values: AsanaCustomFieldValueShape[],
  defs: AsanaCustomFieldDef[],
): CanonicalCustomFieldValue[] {
  const byId = new Map(defs.map((d) => [d.gid, d]));
  return values.flatMap((value) => {
    const def = byId.get(value.gid);
    if (!def || !FIELD_TYPES[def.resource_subtype]) return [];
    const mapped = customFieldValue(def, value);
    return mapped === null ? [] : [{ fieldSourceId: value.gid, value: mapped }];
  });
}

// notes is plain text. Markdown treats a newline-separated pair of paragraphs
// the same way Asana renders them, so the text passes through nearly as written:
// trailing whitespace is trimmed per line and blank-line paragraphs are kept.
export function asanaNotesToMarkdown(notes: string): string {
  return notes
    .split('\n')
    .map((line) => line.trimEnd())
    .join('\n')
    .trim();
}

// The notes as written, then the task's Asana URL, last, so every imported issue
// can still be found by it.
export function asanaTaskDescription(task: AsanaTask): string {
  const parts: string[] = [];
  const body = asanaNotesToMarkdown(task.notes ?? '');
  if (body) parts.push(body);
  if (task.permalink_url) parts.push(`Imported from Asana: ${task.permalink_url}`);
  return parts.join('\n\n');
}

// The gid of the section this task sits in for the imported project, or null.
// A task in several sections of one project takes the first membership.
export function asanaTaskSectionGid(task: AsanaTask, projectGid: string): string | null {
  for (const m of task.memberships ?? []) {
    if (m.project?.gid === projectGid && m.section?.gid) return m.section.gid;
  }
  return null;
}

// userEmails holds what the adapter read from each user's record (null when the
// record has no visible email or cannot be read); memberEmails is the manual
// fallback matched at job creation.
function emailFor(
  gid: string,
  userEmails: ReadonlyMap<string, string | null>,
  memberEmails: Record<string, string>,
): string | null {
  return userEmails.get(gid) ?? memberEmails[gid] ?? null;
}

// Asana tasks have no numeric sequence or key; sequenceId is 0 everywhere. It
// only feeds cross-reference rewriting, which never runs for Asana because
// projectKey(config) is null — a task is referred to by its permalink, not a key.
export function mapAsanaTask(
  task: AsanaTask,
  scope: AsanaScope,
  fieldDefs: AsanaCustomFieldDef[],
  userEmails: ReadonlyMap<string, string | null>,
  parentGidOverride?: string,
): CanonicalIssue {
  const sectionGid = asanaTaskSectionGid(task, scope.projectGid);
  const assigneeEmail = task.assignee?.gid
    ? emailFor(task.assignee.gid, userEmails, scope.memberEmails)
    : null;
  const watcherEmails = [
    ...new Set(
      (task.followers ?? [])
        .map((f) => emailFor(f.gid, userEmails, scope.memberEmails))
        .filter((e): e is string => !!e && e !== assigneeEmail),
    ),
  ];
  const labelSourceIds = (task.tags ?? []).map((t) => t.gid);
  if (scope.sectionsAs === 'labels' && sectionGid) labelSourceIds.push(sectionGid);
  return {
    sourceId: task.gid,
    sequenceId: 0,
    title: task.name,
    descriptionMarkdown: asanaTaskDescription(task),
    stateSourceId: task.completed
      ? ASANA_COMPLETED_STATE_ID
      : (sectionGid ?? ASANA_NO_SECTION_STATE_ID),
    initiativeSourceId: scope.sectionsAs === 'initiatives' ? sectionGid : null,
    assigneeEmail,
    watcherEmails,
    labelSourceIds,
    cycleSourceId: null,
    parentSourceId: task.parent?.gid ?? parentGidOverride ?? null,
    priority: null,
    startDate: task.start_on ?? null,
    dueDate: task.due_on ?? null,
    customFields: mapAsanaCustomFieldValues(task.custom_fields ?? [], fieldDefs),
    createdAt: task.created_at,
    updatedAt: task.modified_at,
    archivedAt: null,
  };
}

// Oldest first, the order the Create phase writes comments in. Asana comments
// have no replies. An author whose record cannot be read keeps the name the
// story carries and a null email, then the memberEmails fallback.
export function mapAsanaComments(
  stories: AsanaStory[],
  userEmails: ReadonlyMap<string, string | null>,
  memberEmails: Record<string, string>,
): CanonicalComment[] {
  return stories
    .filter((s) => s.type === 'comment')
    .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at))
    .map((s) => ({
      sourceId: s.gid,
      authorEmail: s.created_by?.gid ? emailFor(s.created_by.gid, userEmails, memberEmails) : null,
      authorName: s.created_by?.name || 'Asana',
      bodyMarkdown: s.text ?? '',
      createdAt: s.created_at,
      replyToSourceId: null,
    }));
}

// Task X depends on D means D blocks X. The relation is emitted once, from X's
// own dependency list; nothing reads X's dependents, so no pair is written twice.
export function asanaDependencyRelations(
  taskGid: string,
  dependencyGids: string[],
): { kind: 'blocks'; sourceIssueSourceId: string; targetIssueSourceId: string }[] {
  return dependencyGids
    .filter((gid) => gid !== taskGid)
    .map((gid) => ({ kind: 'blocks', sourceIssueSourceId: gid, targetIssueSourceId: taskGid }));
}

// Every attachment of the task. Asana attachments carry no mime type; the
// content type comes from the filename. size is present only for direct uploads
// (resource_subtype 'asana'); anything else claims 0 and the byte limit of the
// download itself decides.
export function mapAsanaAttachments(attachments: AsanaAttachment[]): CanonicalAttachment[] {
  const names = uniqueFilenames(attachments.map((a) => a.name.trim() || 'file'));
  return attachments.map((a, i) => ({
    sourceId: a.gid,
    filename: names[i]!,
    contentType: contentTypeForFilename(names[i]!),
    sizeBytes: a.size ?? 0,
  }));
}
