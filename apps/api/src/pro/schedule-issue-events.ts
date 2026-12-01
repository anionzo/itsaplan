import { db, agentRun, agentSchedule, aiAgent } from '@repo/db';
import { and, eq, gt, inArray, sql } from 'drizzle-orm';
import { HttpError } from '#shared/lib';
import {
  setScheduleTypes,
  setScheduleOptionsCheck,
  setScheduleIssueFilter,
  type ScheduleOptions,
  type ScheduleOptionsInput,
  type ScheduleForExtension,
} from '#modules/agents/schedules/extension';
import { queueScheduleRuns } from '#modules/agents/schedules/issue-runs';
import { onProjectEvent, type ProjectEvent } from '#modules/webhooks/emit';
import { actorId } from '#modules/issues/activity';
import { remapViewFilters } from '#modules/projects/copy';
import { getProjectById } from '#modules/projects/service';
import { listColumns } from '#modules/columns/service';
import { listIssues } from '#modules/issues/service';
import { applyFilters } from '#modules/views/filters';

// The four issue-event trigger types this build adds to agent schedules. The strings
// are fixed: the web dialog names them, and a schedule stored with one must keep
// meaning it.
export const ISSUE_EVENT_TYPES = [
  'issue.created',
  'issue.assigned',
  'issue.label_added',
  'comment.created',
] as const;

// Webhook events and the schedule type they feed. The label schedule fires off
// issue.label_changed because that is what the core emits; the added half is
// separated below.
const EVENT_TO_TYPE: Record<string, (typeof ISSUE_EVENT_TYPES)[number]> = {
  'issue.created': 'issue.created',
  'issue.assigned': 'issue.assigned',
  'issue.label_changed': 'issue.label_added',
  'comment.created': 'comment.created',
};

function ownsType(type: string): boolean {
  return (ISSUE_EVENT_TYPES as readonly string[]).includes(type);
}

// What a schedule of these types may carry: `filters` narrows which issues start a run
// (a view's FilterSet shape), `maxRunsPerHour` caps how many runs the schedule starts in
// a sliding hour. Anything else is stripped rather than refused, so a downgrade to CE —
// where the options check refuses all options — never happens with half-valid input.
async function checkIssueEventOptions(input: ScheduleOptionsInput): Promise<ScheduleOptions> {
  if (!ownsType(input.type)) return input.options;
  const cleaned: ScheduleOptions = {};
  const { filters, maxRunsPerHour } = input.options as {
    filters?: unknown;
    maxRunsPerHour?: unknown;
  };
  if (filters !== undefined) {
    if (typeof filters !== 'object' || filters === null || Array.isArray(filters)) {
      throw new HttpError(400, 'Schedule filters must be a filter object');
    }
    const conditions = (filters as { conditions?: unknown }).conditions;
    if (conditions !== undefined && !Array.isArray(conditions)) {
      throw new HttpError(400, 'Schedule filters conditions must be a list');
    }
    cleaned.filters = input.copy ? remapViewFilters(filters, input.copy) : filters;
  }
  if (maxRunsPerHour !== undefined) {
    if (
      typeof maxRunsPerHour !== 'number' ||
      !Number.isInteger(maxRunsPerHour) ||
      maxRunsPerHour < 1 ||
      maxRunsPerHour > 100
    ) {
      throw new HttpError(400, 'maxRunsPerHour must be a whole number between 1 and 100');
    }
    cleaned.maxRunsPerHour = maxRunsPerHour;
  }
  return cleaned;
}

// Which of the candidate issues start a run of the schedule: the ones the schedule's
// filters keep, evaluated against the issue's current values. Types this extension does
// not own pass unchanged, as does a schedule with no filters.
async function filterIssueEventIssues(
  schedule: ScheduleForExtension,
  issueIds: number[],
): Promise<number[]> {
  if (!ownsType(schedule.type)) return issueIds;
  const filters = schedule.options.filters;
  if (!filters) return issueIds;
  const project = await getProjectById(schedule.projectId);
  if (!project) return [];
  const [issues, columns] = await Promise.all([listIssues(project), listColumns(project.id)]);
  const candidates = issues.filter((row) => issueIds.includes(row.id));
  if (candidates.length === 0) return [];
  return applyFilters(candidates, filters, columns).map((row) => row.id);
}

async function isAgentUser(userId: string): Promise<boolean> {
  const rows = await db
    .select({ id: aiAgent.id })
    .from(aiAgent)
    .where(eq(aiAgent.userId, userId))
    .limit(1);
  return rows.length > 0;
}

// The schedules at their cap stay out: runs the schedule has queued in the last hour,
// counted on nextAttemptAt — the queue time for an undelayed run, and close enough for
// a delayed one, since the cap exists to stop storms rather than to meter exactly.
async function dropCappedSchedules<T extends { id: number; options: ScheduleOptions }>(
  schedules: T[],
): Promise<T[]> {
  const capped = new Map<number, number>();
  for (const schedule of schedules) {
    const cap = schedule.options.maxRunsPerHour;
    if (typeof cap === 'number') capped.set(schedule.id, cap);
  }
  if (capped.size === 0) return schedules;
  const counts = await db
    .select({ scheduleId: agentRun.scheduleId, count: sql<number>`count(*)::int` })
    .from(agentRun)
    .where(
      and(
        inArray(agentRun.scheduleId, [...capped.keys()]),
        gt(agentRun.nextAttemptAt, sql`now() - interval '1 hour'`),
      ),
    )
    .groupBy(agentRun.scheduleId);
  const countBySchedule = new Map(counts.map((row) => [row.scheduleId, row.count]));
  return schedules.filter((schedule) => {
    const cap = capped.get(schedule.id);
    return cap === undefined || (countBySchedule.get(schedule.id) ?? 0) < cap;
  });
}

const LEADS: Record<
  (typeof ISSUE_EVENT_TYPES)[number],
  (issue: { identifier: string; title: string }) => string
> = {
  'issue.created': (row) => `Work item ${row.identifier}: "${row.title}" was created.`,
  'issue.assigned': (row) => `Work item ${row.identifier}: "${row.title}" was assigned.`,
  'issue.label_added': (row) => `Work item ${row.identifier}: "${row.title}" had a label added.`,
  'comment.created': (row) => `Work item ${row.identifier}: "${row.title}" received a new comment.`,
};

async function onIssueEvent({ projectId, type, actor, load }: ProjectEvent): Promise<void> {
  const scheduleType = EVENT_TO_TYPE[type];
  if (!scheduleType) return;
  // A change made by any agent starts no run, or one agent's output would feed the
  // next agent's trigger forever.
  const userId = actorId(actor);
  if (userId && (await isAgentUser(userId))) return;

  const schedules = await db
    .select({ id: agentSchedule.id, options: agentSchedule.options })
    .from(agentSchedule)
    .where(
      and(
        eq(agentSchedule.projectId, projectId),
        eq(agentSchedule.type, scheduleType),
        eq(agentSchedule.status, 'active'),
      ),
    );
  if (schedules.length === 0) return;

  const payloads = (await load()) as Record<string, unknown>[];
  if (type === 'issue.label_changed') {
    // The core event covers removals too; only a change that added a label fires.
    const added = payloads.some((payload) => {
      const change = payload.labelChange as { added?: unknown[] } | undefined;
      return (change?.added?.length ?? 0) > 0;
    });
    if (!added) return;
  }
  const key = type === 'comment.created' ? 'issueId' : 'id';
  const issueIds = [
    ...new Set(
      payloads.map((payload) => payload[key]).filter((id): id is number => typeof id === 'number'),
    ),
  ];
  if (issueIds.length === 0) return;

  const eligible = await dropCappedSchedules(schedules);
  if (eligible.length === 0) return;
  await queueScheduleRuns(
    eligible.map((schedule) => schedule.id),
    issueIds,
    userId,
    LEADS[scheduleType],
  );
}

// Registered once from pro/index.ts, and again by the tests of this build. A re-install
// replaces the listener rather than stacking a second one, so installing is idempotent.
let uninstall: (() => void) | null = null;

export function installScheduleIssueEvents(): void {
  uninstall?.();
  setScheduleTypes([...ISSUE_EVENT_TYPES]);
  setScheduleOptionsCheck(checkIssueEventOptions);
  setScheduleIssueFilter(filterIssueEventIssues);
  uninstall = onProjectEvent(onIssueEvent);
}
