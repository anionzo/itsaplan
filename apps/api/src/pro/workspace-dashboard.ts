import { Elysia, t } from 'elysia';
import {
  db,
  team,
  teamMember,
  project,
  aiAgent,
  issue,
  projectColumn,
  agentSchedule,
  issueWorklog,
  user,
  workspaceStoredBytes,
} from '@repo/db';
import { and, eq, isNull, isNotNull, ne, sql, inArray } from 'drizzle-orm';
import { authContext } from '#shared/auth-context';
import { guards } from '#shared/guards';
import { errors } from '#shared/responses';
import { workspaceParams } from '#modules/workspaces/model';
import { getAgentAnalytics, workspaceScope } from '#modules/agents/core/runtime/analytics';

// The workspace overview its owner and admins open first: summary counts, agent
// activity, the scheduled runs of the next week, time logged, issue flow and the most
// active projects and teams. One endpoint for all blocks — they have no independent
// use, and the page renders in a single round-trip. Archived projects are left out
// everywhere except the storage they still hold.

async function teamIdsOf(workspaceId: number): Promise<number[]> {
  const rows = await db.select({ id: team.id }).from(team).where(eq(team.workspaceId, workspaceId));
  return rows.map((row) => row.id);
}

async function summary(workspaceId: number, teamIds: number[]) {
  if (teamIds.length === 0) {
    return { teams: 0, projects: 0, people: 0, agents: 0, openIssues: 0, storageBytes: 0 };
  }
  const [counts] = await db
    .select({
      projects: sql<number>`count(distinct ${project.id})::int`,
    })
    .from(project)
    .where(and(inArray(project.teamId, teamIds), isNull(project.archivedAt)));
  const [agentCount] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(aiAgent)
    .where(inArray(aiAgent.teamId, teamIds));
  const [people] = await db
    .select({ count: sql<number>`count(distinct ${teamMember.userId})::int` })
    .from(teamMember)
    .where(and(inArray(teamMember.teamId, teamIds), ne(teamMember.role, 'agent')));
  const [open] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(issue)
    .innerJoin(projectColumn, eq(projectColumn.id, issue.columnId))
    .innerJoin(project, eq(project.id, issue.projectId))
    .where(
      and(
        inArray(project.teamId, teamIds),
        isNull(project.archivedAt),
        sql`${projectColumn.stateType} NOT IN ('completed', 'canceled')`,
      ),
    );
  return {
    teams: teamIds.length,
    projects: counts?.projects ?? 0,
    people: people?.count ?? 0,
    agents: agentCount?.count ?? 0,
    openIssues: open?.count ?? 0,
    storageBytes: await workspaceStoredBytes(workspaceId),
  };
}

async function upcomingSchedules(teamIds: number[]) {
  if (teamIds.length === 0) return [];
  const rows = await db
    .select({
      id: agentSchedule.id,
      name: agentSchedule.name,
      nextRunAt: agentSchedule.nextRunAt,
      agentName: user.name,
      projectId: agentSchedule.projectId,
    })
    .from(agentSchedule)
    .innerJoin(aiAgent, eq(aiAgent.id, agentSchedule.agentId))
    .innerJoin(user, eq(user.id, aiAgent.userId))
    .innerJoin(project, eq(project.id, agentSchedule.projectId))
    .where(
      and(
        inArray(project.teamId, teamIds),
        eq(agentSchedule.type, 'cron'),
        eq(agentSchedule.status, 'active'),
        isNotNull(agentSchedule.nextRunAt),
        sql`${agentSchedule.nextRunAt} < now() + interval '7 days'`,
      ),
    )
    .orderBy(agentSchedule.nextRunAt)
    .limit(5);
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    agentName: row.agentName,
    projectId: row.projectId,
    nextRunAt: row.nextRunAt?.toISOString() ?? null,
  }));
}

// Minutes logged per day over the last 30 days; only projects with time logging on
// have entries at all.
async function timeLogged(teamIds: number[]) {
  if (teamIds.length === 0) return [];
  const rows = await db
    .select({
      day: sql<string>`to_char(${issueWorklog.spentOn}, 'YYYY-MM-DD')`,
      minutes: sql<number>`sum(${issueWorklog.minutes})::int`,
    })
    .from(issueWorklog)
    .innerJoin(issue, eq(issue.id, issueWorklog.issueId))
    .innerJoin(project, eq(project.id, issue.projectId))
    .where(and(inArray(project.teamId, teamIds), sql`${issueWorklog.spentOn} >= current_date - 29`))
    .groupBy(issueWorklog.spentOn)
    .orderBy(issueWorklog.spentOn);
  return rows;
}

// Issues created and closed per week over the last five weeks. Closed is the week the
// issue entered a completed or canceled column, read off its activities.
async function issueFlow(teamIds: number[]) {
  if (teamIds.length === 0) return [];
  const rows = await db.execute(sql`
    WITH ws_projects AS (
      SELECT p.id FROM project p WHERE p.team_id IN (${sql.join(
        teamIds.map((id) => sql`${id}`),
        sql`,`,
      )})
        AND p.archived_at IS NULL
    )
    SELECT date_trunc('week', i.created_at)::date::text AS week,
           count(*)::int AS created,
           count(*) FILTER (WHERE c.state_type IN ('completed', 'canceled'))::int AS closed
      FROM issue i
      JOIN project_column c ON c.id = i.column_id
     WHERE i.project_id IN (SELECT id FROM ws_projects)
       AND i.created_at >= date_trunc('week', now()) - interval '4 weeks'
     GROUP BY 1
     ORDER BY 1
  `);
  return rows as unknown as { week: string; created: number; closed: number }[];
}

// The projects and teams activity touched last, by the newest issue activity row of
// each. A project with none still counts, ordered by its own creation.
async function activeProjects(teamIds: number[]) {
  if (teamIds.length === 0) return [];
  const rows = await db.execute(sql`
    SELECT p.id, p.key, p.name, p.team_id AS "teamId",
           max(a.created_at) AS last_activity
      FROM project p
      LEFT JOIN issue i ON i.project_id = p.id
      LEFT JOIN issue_activity a ON a.issue_id = i.id
     WHERE p.team_id IN (${sql.join(
       teamIds.map((id) => sql`${id}`),
       sql`,`,
     )})
       AND p.archived_at IS NULL
     GROUP BY p.id, p.key, p.name, p.team_id
     ORDER BY max(a.created_at) DESC NULLS LAST, p.id
     LIMIT 5
  `);
  return (
    rows as unknown as {
      id: number;
      key: string;
      name: string;
      teamId: number;
      last_activity: string | null;
    }[]
  ).map((row) => ({
    id: row.id,
    key: row.key,
    name: row.name,
    teamId: row.teamId,
    lastActivityAt: row.last_activity ? new Date(row.last_activity).toISOString() : null,
  }));
}

async function activeTeams(workspaceId: number) {
  const rows = await db.execute(sql`
    SELECT t.id, t.name, max(a.created_at) AS last_activity
      FROM team t
      LEFT JOIN project p ON p.team_id = t.id
      LEFT JOIN issue i ON i.project_id = p.id
      LEFT JOIN issue_activity a ON a.issue_id = i.id
     WHERE t.workspace_id = ${workspaceId}
     GROUP BY t.id, t.name
     ORDER BY max(a.created_at) DESC NULLS LAST, t.id
     LIMIT 5
  `);
  return (rows as unknown as { id: number; name: string; last_activity: string | null }[]).map(
    (row) => ({
      id: row.id,
      name: row.name,
      lastActivityAt: row.last_activity ? new Date(row.last_activity).toISOString() : null,
    }),
  );
}

export const proWorkspaceDashboardRoutes = new Elysia({
  name: 'pro-workspace-dashboard',
  detail: { tags: ['Workspaces'] },
})
  .use(authContext)
  .use(guards)

  .get(
    '/workspaces/:workspaceId/dashboard',
    async ({ standing }) => {
      const teamIds = await teamIdsOf(standing.workspaceId);
      const scope = await workspaceScope(standing.workspaceId);
      const analytics = await getAgentAnalytics(scope, 30);
      return {
        summary: await summary(standing.workspaceId, teamIds),
        agents: {
          totals: analytics.totals,
          tokensPerDay: analytics.tokensPerDay,
        },
        schedules: await upcomingSchedules(teamIds),
        timeLogged: await timeLogged(teamIds),
        issueFlow: await issueFlow(teamIds),
        activeProjects: await activeProjects(teamIds),
        activeTeams: await activeTeams(standing.workspaceId),
      };
    },
    {
      workspaceManager: true,
      params: workspaceParams,
      response: { 200: t.Any(), ...errors(401, 403, 404) },
      detail: {
        summary: 'Read the workspace dashboard',
        description:
          'Summary counts, agent activity of the last 30 days, the scheduled runs of the next ' +
          'week, time logged, the weekly issue flow and the most active projects and teams. ' +
          'Agent figures cover internal agents only: an external agent writes no traces.',
      },
    },
  );
