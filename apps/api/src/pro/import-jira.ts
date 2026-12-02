import { db, projectMember, user } from '@repo/db';
import { and, eq, inArray } from 'drizzle-orm';
import { HttpError } from '#shared/lib';
import { pinnedFetch } from '#shared/net';
import {
  insertImportJob,
  type ImportJobChoices,
  type ImportJobDto,
} from '#modules/import-export/service';

// The Jira side of import jobs: checking a credential, listing the projects it
// can see, previewing a project's statuses, and validating a job's Jira fields.
// Cloud is REST v3 with basic auth (email + API token), Data Center REST v2 with
// a personal access token. The worker's own reader is
// apps/worker/src/jira-adapter.ts; the api does not depend on the worker, so the
// small status mapping below is repeated here, as Plane's, Linear's and
// Trello's are.

type StateCategory = 'backlog' | 'unstarted' | 'started' | 'completed' | 'canceled';
export type JiraFetch = typeof pinnedFetch;

export interface JiraProjectOption {
  key: string;
  name: string;
}

export interface JiraStateOption {
  id: string;
  name: string;
  category: StateCategory;
}

export interface CreateJiraImportJobInput {
  source: 'jira';
  // Cloud: host like "https://your-domain.atlassian.net", the account's email
  // and an API token. Data Center: the instance's base URL and a PAT.
  host?: string;
  email?: string;
  apiToken?: string;
  baseUrl?: string;
  pat?: string;
  jiraProjectKey: string;
  epicsAsInitiatives?: boolean;
  // Jira accountId (or user key) -> itsaplan user id, the manual match for the
  // emails Jira hides.
  memberMap?: Record<string, string>;
}

type JiraCredential =
  { host: string; email: string; apiToken: string } | { baseUrl: string; pat: string };

const PROJECT_KEY = /^[A-Z][A-Z0-9]*$/;

// Mirrors jiraStatusCategory in apps/worker/src/jira-mapping.ts.
const STATE_CATEGORY_MAP: Record<string, StateCategory> = {
  indeterminate: 'started',
  done: 'completed',
};

function normalizeUrl(raw: string, field: string): string {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new HttpError(400, `${field} must be a valid URL`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new HttpError(400, `${field} must be a valid URL`);
  }
  // The path stays: a Data Center instance often lives under a context path.
  return url.toString().replace(/\/+$/, '');
}

function credentialOf(input: CreateJiraImportJobInput): JiraCredential {
  const host = input.host?.trim() ?? '';
  const email = input.email?.trim() ?? '';
  const apiToken = input.apiToken?.trim() ?? '';
  const baseUrl = input.baseUrl?.trim() ?? '';
  const pat = input.pat?.trim() ?? '';
  const cloud = host !== '' || email !== '' || apiToken !== '';
  const dataCenter = baseUrl !== '' || pat !== '';
  if (cloud && dataCenter) {
    throw new HttpError(400, 'give either the cloud host, email and apiToken, or baseUrl and pat');
  }
  if (cloud) {
    if (!host) throw new HttpError(400, 'host is required');
    if (!email) throw new HttpError(400, 'email is required');
    if (!apiToken) throw new HttpError(400, 'apiToken is required');
    return { host: normalizeUrl(host, 'host'), email, apiToken };
  }
  if (!baseUrl) throw new HttpError(400, 'baseUrl is required');
  if (!pat) throw new HttpError(400, 'pat is required');
  return { baseUrl: normalizeUrl(baseUrl, 'baseUrl'), pat };
}

function isCloud(
  credential: JiraCredential,
): credential is { host: string; email: string; apiToken: string } {
  return 'apiToken' in credential;
}

function authorization(credential: JiraCredential): string {
  if (isCloud(credential)) {
    return `Basic ${Buffer.from(`${credential.email}:${credential.apiToken}`).toString('base64')}`;
  }
  return `Bearer ${credential.pat}`;
}

function apiBase(credential: JiraCredential): string {
  return isCloud(credential) ? `${credential.host}/rest/api/3` : `${credential.baseUrl}/rest/api/2`;
}

async function jiraGet<T>(
  credential: JiraCredential,
  path: string,
  params: Record<string, string>,
  fetch: JiraFetch,
): Promise<T> {
  const query = new URLSearchParams(params).toString();
  let response: Response;
  try {
    response = await fetch(`${apiBase(credential)}${path}${query ? `?${query}` : ''}`, {
      headers: { Authorization: authorization(credential) },
      timeoutMs: 15_000,
    });
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw new HttpError(502, 'Jira could not be reached.');
  }
  if (response.status === 401 || response.status === 403) {
    throw new HttpError(400, 'Jira rejected the credential.');
  }
  if (response.status === 429) {
    throw new HttpError(502, "Jira's rate limit was reached. Try again in a few minutes.");
  }
  if (response.status === 404) throw new HttpError(400, 'Jira project not found.');
  if (!response.ok) {
    throw new HttpError(502, `Jira request failed with status ${response.status}.`);
  }
  return (await response.json()) as T;
}

interface JiraPaged<T> {
  values?: T[];
  isLast?: boolean;
  startAt?: number;
  total?: number;
}

// Confirms the credential works before anything is stored, and returns every
// project it can see, for the project picker.
export async function testJiraConnection(
  input: CreateJiraImportJobInput,
  fetch: JiraFetch = pinnedFetch,
): Promise<{ projects: JiraProjectOption[] }> {
  const credential = credentialOf(input);
  const projects: JiraProjectOption[] = [];
  if (isCloud(credential)) {
    let startAt = 0;
    for (let page = 0; page < 20; page++) {
      const result = await jiraGet<JiraPaged<JiraProjectOption>>(
        credential,
        '/project/search',
        { startAt: String(startAt), maxResults: '100' },
        fetch,
      );
      const batch = result.values ?? [];
      projects.push(...batch.map((p) => ({ key: p.key, name: p.name })));
      startAt += batch.length;
      if (batch.length === 0 || result.isLast || startAt >= (result.total ?? 0)) break;
    }
  } else {
    const result = await jiraGet<JiraProjectOption[]>(credential, '/project', {}, fetch);
    projects.push(
      ...(Array.isArray(result) ? result : []).map((p) => ({ key: p.key, name: p.name })),
    );
  }
  return { projects: projects.sort((a, b) => a.key.localeCompare(b.key)) };
}

// A project's statuses in no particular order, deduped across issue types, each
// with the category the import would map it to, for the mapping review step.
export async function previewJiraStates(
  input: CreateJiraImportJobInput,
  fetch: JiraFetch = pinnedFetch,
): Promise<{ states: JiraStateOption[] }> {
  const credential = credentialOf(input);
  const key = projectKeyOf(input.jiraProjectKey);
  const byType = await jiraGet<
    { statuses?: { id: string; name: string; statusCategory?: { key: string } }[] }[]
  >(credential, `/project/${encodeURIComponent(key)}/statuses`, {}, fetch);
  const seen = new Set<string>();
  const states: JiraStateOption[] = [];
  for (const type of byType ?? []) {
    for (const status of type.statuses ?? []) {
      if (seen.has(status.id)) continue;
      seen.add(status.id);
      states.push({
        id: status.id,
        name: status.name,
        category: STATE_CATEGORY_MAP[status.statusCategory?.key ?? ''] ?? 'unstarted',
      });
    }
  }
  return { states };
}

function projectKeyOf(raw: string): string {
  const key = raw.trim().toUpperCase();
  if (!key) throw new HttpError(400, 'jiraProjectKey is required');
  if (!PROJECT_KEY.test(key)) {
    throw new HttpError(400, 'jiraProjectKey is not a Jira project key');
  }
  return key;
}

// The worker matches people by email, so each Jira user the user matched is
// stored with the email of that project member. Only a member of this project
// can be matched. Mirrors trello.ts's memberEmails.
async function memberEmails(
  projectId: number,
  memberMap: Record<string, string>,
): Promise<Record<string, string>> {
  const entries = Object.entries(memberMap).filter(([, userId]) => userId.trim() !== '');
  if (entries.length === 0) return {};
  for (const [accountId] of entries) {
    if (!accountId.trim()) {
      throw new HttpError(400, 'memberMap names a Jira account id that is not valid');
    }
  }
  const userIds = [...new Set(entries.map(([, userId]) => userId))];
  const rows = await db
    .select({ userId: user.id, email: user.email })
    .from(projectMember)
    .innerJoin(user, eq(user.id, projectMember.userId))
    .where(and(eq(projectMember.projectId, projectId), inArray(projectMember.userId, userIds)));
  const emailOf = new Map(rows.map((r) => [r.userId, r.email]));
  return Object.fromEntries(
    entries.map(([accountId, userId]) => {
      const email = emailOf.get(userId);
      if (!email) throw new HttpError(400, 'memberMap names someone who is not in this project');
      return [accountId, email];
    }),
  );
}

// What createJiraImportJob stores for a Jira job: the credential and config the
// worker's import-sources.ts reads back.
export async function jiraJobFields(projectId: number, input: CreateJiraImportJobInput) {
  const credential = credentialOf(input);
  const jiraProjectKey = projectKeyOf(input.jiraProjectKey);
  const emails = await memberEmails(projectId, input.memberMap ?? {});
  return {
    source: 'jira' as const,
    credential,
    config: {
      jiraProjectKey,
      epicsAsInitiatives: input.epicsAsInitiatives ?? true,
      ...(Object.keys(emails).length > 0 ? { memberEmails: emails } : {}),
    },
  };
}

// Creates the job row, credential encrypted, for the worker to pick up.
export async function createJiraImportJob(
  projectId: number,
  actorUserId: string,
  input: CreateJiraImportJobInput,
  choices: ImportJobChoices = {},
): Promise<ImportJobDto> {
  return insertImportJob(projectId, actorUserId, await jiraJobFields(projectId, input), choices);
}
