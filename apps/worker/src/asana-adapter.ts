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
  CanonicalIssue,
  CanonicalInitiative,
  CanonicalLabel,
  CanonicalRelation,
  CanonicalState,
} from './canonical';
import {
  asanaDependencyRelations,
  asanaSectionLabels,
  mapAsanaAttachments,
  mapAsanaComments,
  mapAsanaCustomFields,
  mapAsanaInitiatives,
  mapAsanaLabels,
  mapAsanaStates,
  mapAsanaTask,
  type AsanaAttachment,
  type AsanaCustomFieldDef,
  type AsanaScope,
  type AsanaSection,
  type AsanaStory,
  type AsanaTag,
  type AsanaTask,
} from './asana-mapping';

// The SourceReader for Asana: its REST API with a personal access token.
// docs/pro-research/imports.md has the spec.

export interface AsanaCredential {
  pat: string;
}

export const ASANA_API_URL = 'https://app.asana.com/api/1.0';
const ASANA_HOSTS = new Set(['app.asana.com']);
const PAGE_SIZE = 100;
const REQUEST_TIMEOUT_MS = 15_000;
// Asana answers 429 with a Retry-After header in seconds; when it is absent the
// documented advice is exponential backoff, so the fallback is a plain 30 seconds.
const RATE_LIMIT_WAIT_MS = 30_000;

const TASK_FIELDS = [
  'name',
  'notes',
  'completed',
  'completed_at',
  'created_at',
  'modified_at',
  'due_on',
  'start_on',
  'permalink_url',
  'num_subtasks',
  'assignee.gid',
  'assignee.name',
  'followers.gid',
  'followers.name',
  'tags.gid',
  'tags.name',
  'memberships.project.gid',
  'memberships.section.gid',
  'parent.gid',
  'custom_fields',
].join(',');

export function asanaAuthorization(credential: AsanaCredential): string {
  return `Bearer ${credential.pat}`;
}

// The token goes to Asana's own host only, never to the storage a download
// redirects to.
export function asanaFileHeaders(
  url: string,
  credential: AsanaCredential,
): Record<string, string> | undefined {
  const parsed = new URL(url);
  return parsed.protocol === 'https:' && ASANA_HOSTS.has(parsed.hostname)
    ? { Authorization: asanaAuthorization(credential) }
    : undefined;
}

interface AsanaPage<T> {
  data: T[];
  next_page?: { offset: string } | null;
}

export class AsanaReader implements SourceReader {
  // One tick reads the project, its sections and its custom fields once. A reader
  // lives for one tick. User records are cached per gid: the same person authors
  // most comments of a project.
  private projectPromise: Promise<{
    gid: string;
    name: string;
    workspace?: { gid: string };
  }> | null = null;
  private sectionsPromise: Promise<AsanaSection[]> | null = null;
  private fieldDefsPromise: Promise<AsanaCustomFieldDef[]> | null = null;
  private readonly users = new Map<
    string,
    Promise<{ email: string | null; name: string } | null>
  >();
  // The initiatives' createdAt fallback, fixed once so every initiative of a job
  // agrees when its section carries no created_at.
  private readonly readerTime = new Date().toISOString();

  constructor(
    private readonly credential: AsanaCredential,
    private readonly scope: AsanaScope,
    private readonly fetch: typeof pinnedFetch = pinnedFetch,
  ) {}

  async describeSource(): Promise<SourceProject> {
    const project = await this.project();
    const workspaceGid = project.workspace?.gid;
    return {
      name: project.name,
      url: workspaceGid ? `https://app.asana.com/0/${workspaceGid}/${this.scope.projectGid}` : null,
    };
  }

  async listStates(): Promise<CanonicalState[]> {
    return mapAsanaStates(await this.sections());
  }

  async listLabels(): Promise<CanonicalLabel[]> {
    const project = await this.project();
    const labels = mapAsanaLabels(
      project.workspace?.gid
        ? await this.paginate<AsanaTag>('/tags', {
            workspace: project.workspace.gid,
            opt_fields: 'name,color',
          })
        : [],
    );
    if (this.scope.sectionsAs === 'labels') {
      labels.push(...asanaSectionLabels(await this.sections()));
    }
    return labels;
  }

  async listCycles(): Promise<CanonicalCycle[]> {
    return [];
  }

  async listCustomFields(): Promise<CanonicalCustomField[]> {
    return mapAsanaCustomFields(await this.fieldDefs());
  }

  async listInitiatives(): Promise<CanonicalInitiative[]> {
    if (this.scope.sectionsAs !== 'initiatives') return [];
    return mapAsanaInitiatives(await this.sections(), this.readerTime);
  }

  // One page of the project's top-level tasks. Asana pages by an opaque offset
  // token in next_page, passed back verbatim. Subtasks are not project members,
  // so each task with num_subtasks > 0 brings its whole subtree along right
  // after it, parent first; a subtask manually added to the project is then
  // seen twice, which import_record's unique index absorbs.
  async listIssues(cursor: string | null): Promise<Page<CanonicalIssue>> {
    const page = await this.get<AsanaPage<AsanaTask>>('/tasks', {
      project: this.scope.projectGid,
      limit: String(PAGE_SIZE),
      opt_fields: TASK_FIELDS,
      ...(cursor ? { offset: cursor } : {}),
    });
    const items: CanonicalIssue[] = [];
    for (const task of page.data) {
      items.push(await this.mapTask(task));
      if ((task.num_subtasks ?? 0) > 0) {
        await this.collectSubtasks(task.gid, items);
      }
    }
    return { items, cursor: page.next_page?.offset ?? null };
  }

  async getIssue(sourceId: string): Promise<CanonicalIssue> {
    const { data: task } = await this.get<{ data: AsanaTask }>(
      `/tasks/${encodeURIComponent(sourceId)}`,
      { opt_fields: TASK_FIELDS },
    );
    return this.mapTask(task);
  }

  async listIssueRelations(issueSourceId: string): Promise<CanonicalRelation[]> {
    const dependencies = await this.paginate<{ gid: string }>(
      `/tasks/${encodeURIComponent(issueSourceId)}/dependencies`,
      {},
    );
    return asanaDependencyRelations(
      issueSourceId,
      dependencies.map((d) => d.gid),
    );
  }

  async listIssueComments(issueSourceId: string): Promise<CanonicalComment[]> {
    const stories = await this.paginate<AsanaStory>(
      `/tasks/${encodeURIComponent(issueSourceId)}/stories`,
      { opt_fields: 'type,text,created_at,created_by.gid,created_by.name' },
    );
    const userEmails = await this.resolveUsers(
      stories.filter((s) => s.type === 'comment').flatMap((s) => s.created_by?.gid ?? []),
    );
    return mapAsanaComments(stories, userEmails, this.scope.memberEmails);
  }

  async listIssueAttachments(issueSourceId: string): Promise<CanonicalAttachment[]> {
    const attachments = await this.paginate<AsanaAttachment>(
      `/tasks/${encodeURIComponent(issueSourceId)}/attachments`,
      { opt_fields: 'name,resource_subtype,size' },
    );
    return mapAsanaAttachments(attachments);
  }

  async listIssueChecklists(): Promise<CanonicalChecklist[]> {
    return [];
  }

  // download_url is fresh for about two minutes, so it is read at the moment of
  // download, never cached. It is an Asana API address that redirects to signed
  // storage; the token goes only to Asana's own host. A file attached through an
  // external service (Box, a Vimeo video message) can carry no download_url at
  // all and is skipped.
  async resolveAttachmentDownload(
    _ownerSourceId: string,
    attachmentSourceId: string,
  ): Promise<AttachmentDownload> {
    const { data: attachment } = await this.get<{
      data: { download_url?: string | null };
    }>(`/attachments/${encodeURIComponent(attachmentSourceId)}`, {
      opt_fields: 'download_url',
    });
    if (!attachment.download_url) {
      throw new AttachmentRejectedError('the attachment has no downloadable file on Asana');
    }
    return resolveDownloadRedirects(
      attachment.download_url,
      {
        source: 'Asana',
        headersFor: (url) => asanaFileHeaders(url, this.credential),
        rateLimitWaitMs: RATE_LIMIT_WAIT_MS,
      },
      this.fetch,
    );
  }

  private async mapTask(task: AsanaTask, parentGidOverride?: string): Promise<CanonicalIssue> {
    const userEmails = await this.resolveUsers([
      task.assignee?.gid ?? '',
      ...(task.followers ?? []).map((f) => f.gid),
    ]);
    return mapAsanaTask(task, this.scope, await this.fieldDefs(), userEmails, parentGidOverride);
  }

  private async collectSubtasks(parentGid: string, items: CanonicalIssue[]): Promise<void> {
    const subtasks = await this.paginate<AsanaTask>(
      `/tasks/${encodeURIComponent(parentGid)}/subtasks`,
      { opt_fields: TASK_FIELDS },
    );
    for (const subtask of subtasks) {
      items.push(await this.mapTask(subtask, parentGid));
      if ((subtask.num_subtasks ?? 0) > 0) {
        await this.collectSubtasks(subtask.gid, items);
      }
    }
  }

  // Fetches every user record once and answers gid -> email. A record the token
  // cannot read (404/403) or that hides its email leaves null, and the mapping
  // falls back to the job's memberEmails.
  private async resolveUsers(gids: string[]): Promise<Map<string, string | null>> {
    const unique = [...new Set(gids.filter((g) => g !== ''))];
    await Promise.all(unique.map((gid) => this.user(gid)));
    const emails = new Map<string, string | null>();
    for (const gid of unique) {
      const user = await this.users.get(gid)!;
      emails.set(gid, user?.email ?? null);
    }
    return emails;
  }

  private user(gid: string): Promise<{ email: string | null; name: string } | null> {
    let promise = this.users.get(gid);
    if (!promise) {
      promise = this.get<{ data: { email?: string; name?: string } } | null>(
        `/users/${encodeURIComponent(gid)}`,
        { opt_fields: 'email,name' },
        [403, 404],
      ).then((body) =>
        body ? { email: body.data.email ?? null, name: body.data.name ?? '' } : null,
      );
      this.users.set(gid, promise);
    }
    return promise;
  }

  private project(): Promise<{ gid: string; name: string; workspace?: { gid: string } }> {
    this.projectPromise ??= this.get<{
      data: { gid: string; name: string; workspace?: { gid: string } };
    }>(`/projects/${encodeURIComponent(this.scope.projectGid)}`, {
      opt_fields: 'name,workspace.gid',
    }).then((body) => body.data);
    return this.projectPromise;
  }

  private sections(): Promise<AsanaSection[]> {
    this.sectionsPromise ??= this.paginate<AsanaSection>(
      `/projects/${encodeURIComponent(this.scope.projectGid)}/sections`,
      { opt_fields: 'name,created_at' },
    );
    return this.sectionsPromise;
  }

  private fieldDefs(): Promise<AsanaCustomFieldDef[]> {
    this.fieldDefsPromise ??= this.paginate<{
      custom_field: AsanaCustomFieldDef;
    }>(`/projects/${encodeURIComponent(this.scope.projectGid)}/custom_field_settings`, {
      opt_fields:
        'custom_field.gid,custom_field.name,custom_field.resource_subtype,custom_field.enum_options.gid,custom_field.enum_options.name,custom_field.enum_options.enabled',
    }).then((settings) => settings.map((s) => s.custom_field));
    return this.fieldDefsPromise;
  }

  // Walks an offset-paginated list to its end, for the small per-issue or
  // project-level lists the contract wants whole.
  private async paginate<T>(path: string, params: Record<string, string>): Promise<T[]> {
    const all: T[] = [];
    let offset: string | null = null;
    do {
      const page: AsanaPage<T> = await this.get<AsanaPage<T>>(path, {
        limit: String(PAGE_SIZE),
        ...params,
        ...(offset ? { offset } : {}),
      });
      all.push(...page.data);
      offset = page.next_page?.offset ?? null;
    } while (offset !== null);
    return all;
  }

  // A status in `missing` answers null instead of failing the request.
  private async get<T>(
    path: string,
    params: Record<string, string> = {},
    missing: number[] = [],
  ): Promise<T> {
    const query = new URLSearchParams(params).toString();
    const res = await this.fetch(`${ASANA_API_URL}${path}${query ? `?${query}` : ''}`, {
      headers: { Authorization: asanaAuthorization(this.credential) },
      timeoutMs: REQUEST_TIMEOUT_MS,
    });
    if (res.status === 429) {
      const retryAfter = Number(res.headers.get('retry-after'));
      throw new SourceRateLimitedError(
        Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : RATE_LIMIT_WAIT_MS,
        'Asana rate limit reached',
      );
    }
    if (missing.includes(res.status)) return null as T;
    if (!res.ok) throw new Error(`Asana request failed: HTTP ${res.status}`);
    return (await res.json()) as T;
  }
}

// Registration snippet for import-sources.ts (the orchestrator applies it):
//
// registerImportSource<AsanaCredential, AsanaImportConfig>('asana', {
//   buildReader(credential, config, jobId) {
//     const keys = credential && typeof credential === 'object' ? Object.keys(credential) : [];
//     if (keys.length !== 1 || typeof credential.pat !== 'string' || credential.pat === '') {
//       throw new Error(`import job ${jobId} has a credential that is not an Asana token`);
//     }
//     const { asanaProjectGid, sectionsAs } = config;
//     if (!asanaProjectGid || (sectionsAs !== 'labels' && sectionsAs !== 'initiatives')) {
//       throw new Error(`import job ${jobId} has no source project configured`);
//     }
//     return new AsanaReader(credential, {
//       projectGid: asanaProjectGid,
//       sectionsAs,
//       memberEmails: config.memberEmails ?? {},
//     });
//   },
//   // An Asana task has no key-style identifier; it is referred to by its permalink.
//   projectKey: () => null,
// });
//
// with in import-sources.ts:
//
// export interface AsanaImportConfig extends CommonImportConfig {
//   asanaProjectGid: string;
//   sectionsAs: 'labels' | 'initiatives';
//   memberEmails?: Record<string, string>;
// }
