import { db, agentRun, agentSchedule } from '@repo/db';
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
import { remapViewFilters } from '#modules/projects/copy';
import { getProjectById } from '#modules/projects/service';
import { listColumns } from '#modules/columns/service';
import { listIssues } from '#modules/issues/service';
import { applyFilters } from '#modules/views/filters';
import {
  ISSUE_EVENT_TYPES,
  addIssueTriggerHandler,
  installIssueEventListener,
  type IssueTriggerEvent,
} from './issue-events';

// The four issue-event trigger types this build adds to agent schedules.
export { ISSUE_EVENT_TYPES };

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

// The schedule consumer of the shared issue-event listener (./issue-events.ts):
// starts the active schedules of the event's type in the project, capped ones
// excepted. Filters on the issues are applied inside queueScheduleRuns through
// the extension seam.
async function handleScheduleIssueEvent(event: IssueTriggerEvent): Promise<void> {
  const schedules = await db
    .select({ id: agentSchedule.id, options: agentSchedule.options })
    .from(agentSchedule)
    .where(
      and(
        eq(agentSchedule.projectId, event.projectId),
        eq(agentSchedule.type, event.type),
        eq(agentSchedule.status, 'active'),
      ),
    );
  if (schedules.length === 0) return;

  const eligible = await dropCappedSchedules(schedules);
  if (eligible.length === 0) return;
  await queueScheduleRuns(
    eligible.map((schedule) => schedule.id),
    event.issueIds,
    event.userId,
    LEADS[event.type],
  );
}

// Registered once from pro/index.ts, and again by the tests of this build. The
// listener and the handler registration are both idempotent, so installing
// never stacks a second consumer.
export function installScheduleIssueEvents(): void {
  setScheduleTypes([...ISSUE_EVENT_TYPES]);
  setScheduleOptionsCheck(checkIssueEventOptions);
  setScheduleIssueFilter(filterIssueEventIssues);
  addIssueTriggerHandler(handleScheduleIssueEvent);
  installIssueEventListener();
}
