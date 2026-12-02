import { pinnedFetch } from '@repo/net';
import { AttachmentRejectedError, resolveDownloadRedirects } from './attachment-download';
import {
  SourceRateLimitedError,
  type AttachmentDownload,
  type Page,
  type SourceProject,
  type SourceReader,
} from './reader';
import type {
  CanonicalAttachment,
  CanonicalChecklist,
  CanonicalComment,
  CanonicalCustomField,
  CanonicalCycle,
  CanonicalInitiative,
  CanonicalIssue,
  CanonicalIssueType,
  CanonicalLabel,
  CanonicalRelation,
  CanonicalState,
  CanonicalWorklog,
} from './canonical';
import {
  indexJiraFields,
  jiraEpicTypeIds,
  mapJiraAttachments,
  mapJiraComments,
  mapJiraEpicToInitiative,
  mapJiraIssue,
  mapJiraIssueTypes,
  mapJiraLabels,
  mapJiraRelations,
  mapJiraSprints,
  mapJiraStates,
  mapJiraWorklogs,
  type JiraCommentNode,
  type JiraFieldIndex,
  type JiraFieldMeta,
  type JiraIssueNode,
  type JiraIssueTypeNode,
  type JiraScope,
  type JiraSprintNode,
  type JiraStatusNode,
  type JiraWorklogNode,
} from './jira-mapping';

// The SourceReader for Jira: REST v3 on cloud (basic auth with email and API
// token), REST v2 on Data Center (a personal access token as bearer). Issue keys
// ("PROJ-123") are the source ids throughout: they are stable for the one-shot
// import, and the epic link, parent and link payloads all refer to them.

export type JiraCredential =
  { host: string; email: string; apiToken: string } | { baseUrl: string; pat: string };

const PAGE_SIZE = 50;
const SMALL_PAGE_SIZE = 100;
const REQUEST_TIMEOUT_MS = 15_000;
const RATE_LIMIT_WAIT_MS = 60_000;
const MAX_RATE_LIMIT_WAIT_MS = 300_000;

const ISSUE_FIELDS = '*all,-comment,-worklog';

export function isJiraCloudCredential(
  credential: JiraCredential,
): credential is { host: string; email: string; apiToken: string } {
  return 'apiToken' in credential;
}

export function jiraAuthorization(credential: JiraCredential): string {
  if (isJiraCloudCredential(credential)) {
    return `Basic ${Buffer.from(`${credential.email}:${credential.apiToken}`).toString('base64')}`;
  }
  return `Bearer ${credential.pat}`;
}

export function jiraApiBase(credential: JiraCredential): string {
  if (isJiraCloudCredential(credential)) {
    return `${credential.host.replace(/\/+$/, '')}/rest/api/3`;
  }
  return `${credential.baseUrl.replace(/\/+$/, '')}/rest/api/2`;
}

// The address a human opens; the api root of the agile endpoints is the same host.
function webBase(credential: JiraCredential): string {
  return (isJiraCloudCredential(credential) ? credential.host : credential.baseUrl).replace(
    /\/+$/,
    '',
  );
}

// The credential goes to Jira's own host only, never to wherever a download
// redirects.
export function jiraFileHeaders(
  url: string,
  credential: JiraCredential,
): Record<string, string> | undefined {
  const base = new URL(webBase(credential));
  const parsed = new URL(url);
  return parsed.origin === base.origin
    ? { Authorization: jiraAuthorization(credential) }
    : undefined;
}

interface JiraProjectMeta {
  key: string;
  name: string;
  issueTypes?: JiraIssueTypeNode[];
}

interface JiraSearchResult {
  startAt: number;
  maxResults: number;
  total: number;
  issues: JiraIssueNode[];
}

interface JiraPage<T> {
  startAt: number;
  maxResults: number;
  total: number;
  values: T[];
  isLast?: boolean;
}

interface JiraCommentsPage {
  startAt: number;
  maxResults: number;
  total: number;
  comments: JiraCommentNode[];
}

interface JiraWorklogsPage {
  startAt: number;
  maxResults: number;
  total: number;
  worklogs: JiraWorklogNode[];
}

// Jira pages by startAt/maxResults/total, not by opaque cursor, so the contract's
// cursor carries the next offset, base64-encoded to keep it opaque.
export function jiraOffsetCursor(startAt: number): string {
  return Buffer.from(String(startAt)).toString('base64');
}

function cursorOffset(cursor: string | null): number {
  if (cursor === null) return 0;
  const offset = Number(Buffer.from(cursor, 'base64').toString());
  return Number.isInteger(offset) && offset >= 0 ? offset : 0;
}

export class JiraReader implements SourceReader {
  // One tick reads the project, its fields and each issue once. A reader lives
  // for one tick.
  private projectPromise: Promise<JiraProjectMeta> | null = null;
  private fieldIndexPromise: Promise<JiraFieldIndex> | null = null;
  private readonly issues = new Map<string, Promise<JiraIssueNode>>();

  constructor(
    private readonly credential: JiraCredential,
    private readonly scope: JiraScope,
    private readonly fetch: typeof pinnedFetch = pinnedFetch,
  ) {}

  async describeSource(): Promise<SourceProject> {
    const project = await this.project();
    return { name: project.name, url: `${webBase(this.credential)}/browse/${project.key}` };
  }

  async listStates(): Promise<CanonicalState[]> {
    const byType = await this.get<{ statuses?: JiraStatusNode[] }[]>(
      `/project/${encodeURIComponent(this.scope.jiraProjectKey)}/statuses`,
    );
    return mapJiraStates((byType ?? []).flatMap((t) => t.statuses ?? []));
  }

  // Jira labels are strings on the issue; the only list of them is the
  // instance-wide one, so a label the imported project does not use can be
  // created. It sits unused in the project and can be deleted there. A Jira
  // without the endpoint (404) has no labels to import.
  async listLabels(): Promise<CanonicalLabel[]> {
    const names: string[] = [];
    let startAt = 0;
    for (let page = 0; page < 20; page++) {
      const result = await this.get<JiraPage<{ label: string }> | null>(
        '/label',
        { startAt: String(startAt), maxResults: '1000' },
        [404],
      );
      if (!result?.values || result.values.length === 0) break;
      names.push(...result.values.map((v) => v.label));
      startAt += result.values.length;
      if (startAt >= (result.total ?? 0)) break;
    }
    return mapJiraLabels(names);
  }

  // The sprints of the project's boards, cloud and Data Center both answer the
  // agile api when Jira Software is installed. A Jira Core instance has no
  // boards: no cycles.
  async listCycles(): Promise<CanonicalCycle[]> {
    const boards = await this.getAllPages<JiraSprintNode & { id: number }>(
      '/agile/board',
      { projectKeyOrId: this.scope.jiraProjectKey },
      true,
    );
    const sprints: JiraSprintNode[] = [];
    for (const board of boards) {
      const page = await this.getAllPages<JiraSprintNode>(
        `/agile/board/${board.id}/sprint`,
        { state: 'active,future,closed' },
        true,
      );
      sprints.push(...page);
    }
    return mapJiraSprints(sprints);
  }

  async listCustomFields(): Promise<CanonicalCustomField[]> {
    return (await this.fieldIndex()).customFields;
  }

  async listIssueTypes(): Promise<CanonicalIssueType[]> {
    return mapJiraIssueTypes((await this.project()).issueTypes ?? []);
  }

  async listInitiatives(): Promise<CanonicalInitiative[]> {
    if (!this.scope.epicsAsInitiatives) return [];
    const issueTypes = (await this.project()).issueTypes ?? [];
    const epicIds = jiraEpicTypeIds(issueTypes);
    if (epicIds.size === 0) return [];
    const names = issueTypes
      .filter((t) => epicIds.has(t.id))
      .map((t) => `"${t.name.replace(/["\\]/g, '')}"`)
      .join(', ');
    const jql = `project = "${this.scope.jiraProjectKey}" AND issuetype in (${names}) ORDER BY key ASC`;
    const epics: JiraIssueNode[] = [];
    let startAt = 0;
    for (;;) {
      const result = await this.search(jql, startAt, SMALL_PAGE_SIZE);
      epics.push(...result.issues);
      startAt += result.issues.length;
      if (result.issues.length === 0 || startAt >= result.total) break;
    }
    return epics.map((issue) =>
      mapJiraEpicToInitiative(issue, this.scope, webBase(this.credential)),
    );
  }

  async listIssues(cursor: string | null): Promise<Page<CanonicalIssue>> {
    const jql = `project = "${this.scope.jiraProjectKey}" ORDER BY key ASC`;
    const result = await this.search(jql, cursorOffset(cursor), PAGE_SIZE);
    const [index, epicIds] = await Promise.all([this.fieldIndex(), this.epicTypeIds()]);
    const items = result.issues
      .filter(
        (issue) =>
          !(this.scope.epicsAsInitiatives && epicIds.has(issue.fields.issuetype?.id ?? '')),
      )
      .map((issue) => {
        this.issues.set(issue.key, Promise.resolve(issue));
        return mapJiraIssue(issue, this.scope, index, webBase(this.credential));
      });
    const next = cursorOffset(cursor) + result.issues.length;
    return {
      items,
      cursor: result.issues.length === 0 || next >= result.total ? null : jiraOffsetCursor(next),
    };
  }

  async getIssue(sourceId: string): Promise<CanonicalIssue> {
    const [issue, index] = await Promise.all([this.issue(sourceId), this.fieldIndex()]);
    return mapJiraIssue(issue, this.scope, index, webBase(this.credential));
  }

  async listIssueRelations(issueSourceId: string): Promise<CanonicalRelation[]> {
    return mapJiraRelations(
      issueSourceId,
      (await this.issue(issueSourceId)).fields.issuelinks ?? [],
    );
  }

  async listIssueComments(issueSourceId: string): Promise<CanonicalComment[]> {
    const comments: JiraCommentNode[] = [];
    let startAt = 0;
    for (;;) {
      const page = await this.get<JiraCommentsPage>(
        `/issue/${encodeURIComponent(issueSourceId)}/comment`,
        { startAt: String(startAt), maxResults: String(SMALL_PAGE_SIZE) },
      );
      const batch = page.comments ?? [];
      comments.push(...batch);
      startAt += batch.length;
      if (batch.length === 0 || startAt >= (page.total ?? 0)) break;
    }
    return mapJiraComments(comments, this.scope.memberEmails);
  }

  async listIssueAttachments(issueSourceId: string): Promise<CanonicalAttachment[]> {
    return mapJiraAttachments((await this.issue(issueSourceId)).fields.attachment ?? []);
  }

  async listIssueChecklists(): Promise<CanonicalChecklist[]> {
    return [];
  }

  async listIssueWorklogs(issueSourceId: string): Promise<CanonicalWorklog[]> {
    const worklogs: JiraWorklogNode[] = [];
    let startAt = 0;
    for (;;) {
      const page = await this.get<JiraWorklogsPage>(
        `/issue/${encodeURIComponent(issueSourceId)}/worklog`,
        { startAt: String(startAt), maxResults: String(SMALL_PAGE_SIZE) },
      );
      const batch = page.worklogs ?? [];
      worklogs.push(...batch);
      startAt += batch.length;
      if (batch.length === 0 || startAt >= (page.total ?? 0)) break;
    }
    return mapJiraWorklogs(worklogs, this.scope.memberEmails);
  }

  // An epic is an issue; its attachments are read the same way.
  async listInitiativeAttachments(initiativeSourceId: string): Promise<CanonicalAttachment[]> {
    return this.listIssueAttachments(initiativeSourceId);
  }

  // The content URL is re-read fresh from the attachment metadata, then the
  // redirect chain is walked with the credential kept to Jira's own host.
  async resolveAttachmentDownload(
    _ownerSourceId: string,
    attachmentSourceId: string,
  ): Promise<AttachmentDownload> {
    const meta = await this.get<{ content?: string }>(
      `/attachment/${encodeURIComponent(attachmentSourceId)}`,
    );
    if (!meta.content) {
      throw new AttachmentRejectedError('the file is no longer on the Jira issue');
    }
    return resolveDownloadRedirects(
      meta.content,
      {
        source: 'Jira',
        headersFor: (url) => jiraFileHeaders(url, this.credential),
        rateLimitWaitMs: RATE_LIMIT_WAIT_MS,
      },
      this.fetch,
    );
  }

  private project(): Promise<JiraProjectMeta> {
    this.projectPromise ??= this.get<JiraProjectMeta>(
      `/project/${encodeURIComponent(this.scope.jiraProjectKey)}`,
    );
    return this.projectPromise;
  }

  private async epicTypeIds(): Promise<Set<string>> {
    return jiraEpicTypeIds((await this.project()).issueTypes ?? []);
  }

  private issue(key: string): Promise<JiraIssueNode> {
    let issue = this.issues.get(key);
    if (!issue) {
      issue = this.get<JiraIssueNode>(`/issue/${encodeURIComponent(key)}`, {
        fields: ISSUE_FIELDS,
      });
      this.issues.set(key, issue);
    }
    return issue;
  }

  // Field metadata plus, for select fields, the options of their first context.
  // The contexts api is cloud-only; on Data Center a select's options stay empty
  // and its values are not imported.
  private fieldIndex(): Promise<JiraFieldIndex> {
    this.fieldIndexPromise ??= (async () => {
      const fields = await this.get<JiraFieldMeta[]>('/field');
      const options: Record<string, string[]> = {};
      if (isJiraCloudCredential(this.credential)) {
        const candidates = (fields ?? []).filter(
          (f) =>
            f.custom &&
            /customfieldtypes:(select|radiobuttons|multiselect|checkboxes)/i.test(
              f.schema?.custom ?? '',
            ),
        );
        for (const field of candidates) {
          options[field.id] = await this.selectOptions(field.id);
        }
      }
      return indexJiraFields(fields ?? [], options);
    })();
    return this.fieldIndexPromise;
  }

  private async selectOptions(fieldId: string): Promise<string[]> {
    try {
      const contexts = await this.get<JiraPage<{ id: string }>>(
        `/field/${encodeURIComponent(fieldId)}/context`,
        { maxResults: '1' },
      );
      const contextId = contexts.values?.[0]?.id;
      if (!contextId) return [];
      const options = await this.get<JiraPage<{ value: string }>>(
        `/field/${encodeURIComponent(fieldId)}/context/${encodeURIComponent(contextId)}/option`,
        { maxResults: '100' },
      );
      return (options.values ?? []).map((o) => o.value);
    } catch {
      return [];
    }
  }

  private search(jql: string, startAt: number, maxResults: number): Promise<JiraSearchResult> {
    return this.get<JiraSearchResult>('/search', {
      jql,
      startAt: String(startAt),
      maxResults: String(maxResults),
      fields: ISSUE_FIELDS,
    });
  }

  // The agile api has the same paging shape but lives outside /rest/api; a 404
  // means Jira Software is not installed and the concept does not exist.
  private async getAllPages<T>(
    path: string,
    params: Record<string, string>,
    optional = false,
  ): Promise<T[]> {
    const all: T[] = [];
    let startAt = 0;
    for (;;) {
      const page = await this.get<JiraPage<T> | null>(
        path,
        { ...params, startAt: String(startAt), maxResults: String(PAGE_SIZE) },
        optional ? [404] : [],
      );
      if (!page) break;
      const batch = page.values ?? [];
      all.push(...batch);
      startAt += batch.length;
      if (batch.length === 0 || page.isLast || startAt >= (page.total ?? 0)) break;
    }
    return all;
  }

  private async get<T>(
    path: string,
    params: Record<string, string> = {},
    missing: number[] = [],
  ): Promise<T> {
    const base = path.startsWith('/agile')
      ? `${webBase(this.credential)}/rest/agile/1.0${path.slice('/agile'.length)}`
      : `${jiraApiBase(this.credential)}${path}`;
    const query = new URLSearchParams(params).toString();
    const res = await this.fetch(`${base}${query ? `?${query}` : ''}`, {
      headers: { Authorization: jiraAuthorization(this.credential) },
      timeoutMs: REQUEST_TIMEOUT_MS,
    });
    if (res.status === 429) {
      const retryAfter = Number(res.headers.get('retry-after'));
      const waitMs =
        Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : RATE_LIMIT_WAIT_MS;
      throw new SourceRateLimitedError(
        Math.min(MAX_RATE_LIMIT_WAIT_MS, waitMs),
        'Jira rate limit reached',
      );
    }
    if (missing.includes(res.status)) return null as T;
    if (!res.ok) throw new Error(`Jira request failed: HTTP ${res.status}`);
    return (await res.json()) as T;
  }
}

// Registration for apps/worker/src/import-sources.ts (not wired there yet):
//
// registerImportSource<JiraCredential, JiraImportConfig>('jira', {
//   buildReader(credential, config, jobId) {
//     const keys = credential && typeof credential === 'object' ? Object.keys(credential) : [];
//     const cloud =
//       keys.length === 3 &&
//       typeof credential.host === 'string' &&
//       typeof credential.email === 'string' &&
//       typeof credential.apiToken === 'string';
//     const dataCenter =
//       keys.length === 2 &&
//       typeof credential.baseUrl === 'string' &&
//       typeof credential.pat === 'string';
//     if (!cloud && !dataCenter) {
//       throw new Error(`import job ${jobId} has a credential that is not a Jira credential`);
//     }
//     if (!config.jiraProjectKey) {
//       throw new Error(`import job ${jobId} has no source project configured`);
//     }
//     return new JiraReader(credential as JiraCredential, {
//       jiraProjectKey: config.jiraProjectKey,
//       epicsAsInitiatives: config.epicsAsInitiatives ?? true,
//       memberEmails: config.memberEmails ?? {},
//     });
//   },
//   projectKey: (config) => config.jiraProjectKey ?? null,
// });
//
// with, next to the other config interfaces:
//
// export interface JiraImportConfig extends CommonImportConfig {
//   jiraProjectKey: string;
//   epicsAsInitiatives?: boolean;
//   memberEmails?: Record<string, string>;
// }
