import { db, projectMember, user } from '@repo/db';
import { and, eq, inArray } from 'drizzle-orm';
import { HttpError } from '#shared/lib';
import { pinnedFetch } from '#shared/net';
import { insertImportJob, type ImportJobChoices } from '#modules/import-export/service';

// The Asana side of import jobs: checking a personal access token, listing the
// workspaces and projects it can see, previewing a project's sections as the
// states they would map to, and validating a job's Asana fields. Asana's endpoint
// is fixed, so no user-supplied URL is ever fetched. The worker's own reader is
// apps/worker/src/asana-adapter.ts; the api does not depend on the worker, so the
// small section mapping below is repeated here, as Trello's is.

export const ASANA_API_URL = 'https://app.asana.com/api/1.0';

type StateCategory = 'backlog' | 'unstarted' | 'started' | 'completed' | 'canceled';
export type AsanaFetch = typeof pinnedFetch;

// An Asana gid is a numeric string. The token goes in a header, so anything with
// whitespace (a newline would break the header) is refused before it is sent.
const GID_CHARS = /^\d+$/;
const TOKEN_CHARS = /^\S+$/;

export interface AsanaProjectOption {
  gid: string;
  name: string;
  archived: boolean;
}

export interface AsanaWorkspaceOption {
  gid: string;
  name: string;
  projects: AsanaProjectOption[];
}

export interface AsanaStateOption {
  id: string;
  name: string;
  category: StateCategory;
}

export interface CreateAsanaImportJobInput {
  source: 'asana';
  pat: string;
  asanaProjectGid: string;
  sectionsAs: 'labels' | 'initiatives';
  // Asana user gid -> the itsaplan user id of the project member it was matched with.
  memberMap?: Record<string, string>;
}

// Mirrors asanaSectionCategory in apps/worker/src/asana-mapping.ts.
function sectionCategory(name: string): StateCategory {
  if (/\b(done|completed?|finished|closed|shipped|released)\b/i.test(name)) return 'completed';
  if (/\b(doing|in progress|wip|review|testing|qa)\b/i.test(name)) return 'started';
  if (/\b(backlog|ideas?|icebox|someday)\b/i.test(name)) return 'backlog';
  return 'unstarted';
}

function requirePat(pat: string): string {
  const token = pat.trim();
  if (!token) throw new HttpError(400, 'pat is required');
  if (!TOKEN_CHARS.test(token))
    throw new HttpError(400, 'pat is not an Asana personal access token');
  return token;
}

function projectGidOf(raw: string): string {
  const gid = raw.trim();
  if (!gid) throw new HttpError(400, 'asanaProjectGid is required');
  if (!GID_CHARS.test(gid)) throw new HttpError(400, 'asanaProjectGid is not an Asana project gid');
  return gid;
}

interface AsanaPage<T> {
  data: T[];
  next_page?: { offset: string } | null;
}

async function asanaGet<T>(
  pat: string,
  path: string,
  params: Record<string, string>,
  fetch: AsanaFetch,
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${ASANA_API_URL}${path}?${new URLSearchParams(params)}`, {
      headers: { Authorization: `Bearer ${pat}` },
      timeoutMs: 15_000,
    });
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw new HttpError(502, 'Asana could not be reached.');
  }
  if (response.status === 401) throw new HttpError(400, 'Asana rejected the token.');
  if (response.status === 429) {
    throw new HttpError(502, "Asana's rate limit was reached. Try again in a few minutes.");
  }
  // A malformed or unknown project gid.
  if (response.status === 400 || response.status === 404) {
    throw new HttpError(400, 'Asana project not found.');
  }
  if (!response.ok) {
    throw new HttpError(502, `Asana request failed with status ${response.status}.`);
  }
  return (await response.json()) as T;
}

// Walks an offset-paginated list to its end: the pickers need the whole list.
async function asanaPaginate<T>(
  pat: string,
  path: string,
  params: Record<string, string>,
  fetch: AsanaFetch,
): Promise<T[]> {
  const all: T[] = [];
  let offset: string | null = null;
  do {
    const page: AsanaPage<T> = await asanaGet<AsanaPage<T>>(
      pat,
      path,
      {
        limit: '100',
        ...params,
        ...(offset ? { offset } : {}),
      },
      fetch,
    );
    all.push(...page.data);
    offset = page.next_page?.offset ?? null;
  } while (offset !== null);
  return all;
}

// Confirms the token works before anything is stored, and returns every workspace
// it can see with that workspace's projects, active ones first. Archived projects
// are listed too: an archive import wants them.
export async function testAsanaConnection(
  pat: string,
  fetch: AsanaFetch = pinnedFetch,
): Promise<{ workspaces: AsanaWorkspaceOption[] }> {
  const token = requirePat(pat);
  type WorkspaceNode = { gid: string; name: string };
  type ProjectNode = { gid: string; name: string; archived?: boolean };
  const workspaces = await asanaPaginate<WorkspaceNode>(token, '/workspaces', {}, fetch);
  const result: AsanaWorkspaceOption[] = [];
  for (const workspace of workspaces) {
    const projects: ProjectNode[] = [];
    for (const archived of [false, true]) {
      projects.push(
        ...(await asanaPaginate<ProjectNode>(
          token,
          '/projects',
          { workspace: workspace.gid, archived: String(archived), opt_fields: 'name,archived' },
          fetch,
        )),
      );
    }
    result.push({
      gid: workspace.gid,
      name: workspace.name,
      projects: projects
        .map((p) => ({ gid: p.gid, name: p.name, archived: p.archived === true }))
        .sort((a, b) => Number(a.archived) - Number(b.archived) || a.name.localeCompare(b.name)),
    });
  }
  return { workspaces: result.sort((a, b) => a.name.localeCompare(b.name)) };
}

// A project's sections in Asana's own order, each with the category the import
// would map it to, plus the two synthetic states the worker always adds — a
// completed task maps to 'asana:completed' whatever its section, and an
// incomplete one outside any section to 'asana:no-section'.
export async function previewAsanaStates(
  pat: string,
  projectGid: string,
  fetch: AsanaFetch = pinnedFetch,
): Promise<{ states: AsanaStateOption[] }> {
  const token = requirePat(pat);
  const gid = projectGidOf(projectGid);
  const sections = await asanaPaginate<{ gid: string; name: string }>(
    token,
    `/projects/${encodeURIComponent(gid)}/sections`,
    { opt_fields: 'name' },
    fetch,
  );
  return {
    states: [
      ...sections.map((s) => ({ id: s.gid, name: s.name, category: sectionCategory(s.name) })),
      { id: 'asana:completed', name: 'Completed', category: 'completed' as const },
      { id: 'asana:no-section', name: 'No section', category: 'unstarted' as const },
    ],
  };
}

// The worker matches people by email, so each Asana user the user matched is
// stored with the email of that project member. Only a member of this project can
// be matched.
async function memberEmails(
  projectId: number,
  memberMap: Record<string, string>,
): Promise<Record<string, string>> {
  const entries = Object.entries(memberMap).filter(([, userId]) => userId.trim() !== '');
  if (entries.length === 0) return {};
  for (const [gid] of entries) {
    if (!GID_CHARS.test(gid)) {
      throw new HttpError(400, 'memberMap names an Asana user gid that is not valid');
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
    entries.map(([gid, userId]) => {
      const email = emailOf.get(userId);
      if (!email) throw new HttpError(400, 'memberMap names someone who is not in this project');
      return [gid, email];
    }),
  );
}

// What a create route stores for an Asana job: the credential and config the
// worker's import-sources.ts reads back.
export async function asanaJobFields(projectId: number, input: CreateAsanaImportJobInput) {
  const token = requirePat(input.pat);
  const asanaProjectGid = projectGidOf(input.asanaProjectGid);
  if (input.sectionsAs !== 'labels' && input.sectionsAs !== 'initiatives') {
    throw new HttpError(400, "sectionsAs must be 'labels' or 'initiatives'");
  }
  const emails = await memberEmails(projectId, input.memberMap ?? {});
  return {
    source: 'asana' as const,
    credential: { pat: token },
    config: {
      asanaProjectGid,
      sectionsAs: input.sectionsAs,
      ...(Object.keys(emails).length > 0 ? { memberEmails: emails } : {}),
    },
  };
}

// A build's own import routes call this for the Asana source: the credential is
// encrypted and the row left 'pending' for the worker.
export async function createAsanaImportJob(
  projectId: number,
  actorUserId: string,
  input: CreateAsanaImportJobInput,
  choices: ImportJobChoices = {},
) {
  return insertImportJob(projectId, actorUserId, await asanaJobFields(projectId, input), choices);
}
