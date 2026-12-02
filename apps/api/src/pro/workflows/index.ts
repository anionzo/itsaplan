import { Elysia, t } from 'elysia';
import { authContext } from '#shared/auth-context';
import { entityGuard, guards } from '#shared/guards';
import { requireUser } from '#shared/access';
import { noContent } from '#shared/http';
import { accessErrors, commonErrors, errors } from '#shared/responses';
import { projectKeyParams } from '#modules/issues/model';
import { setScopeKinds } from '#modules/sync/service';
import {
  createWorkflowBody,
  runWorkflowBody,
  updateWorkflowBody,
  workflowParams,
  workflowRunParams,
} from './model';
import { mcpTool } from '#mcp/generate';
import {
  cancelWorkflowRun,
  clearWebhookSecret,
  createWorkflow,
  deleteWorkflow,
  getWorkflow,
  getWorkflowRun,
  listWorkflowRuns,
  listWorkflows,
  resumeWorkflowRun,
  rotateWebhookSecret,
  runProjectId,
  startWorkflowRun,
  updateWorkflow,
} from './service';

// Agent workflows: project-scoped chains of agent steps. Runs start manually
// through the route here, or automatically through the cron and issue-event
// triggers of ./triggers.ts. The routes ride on the agent_schedules
// permission — workflows are project automation like schedules, and the nav
// slot upstream reserved for them gates on the same resource.

// The scope the run dock watches: every workflow table moves it through the
// rev_workflow triggers of migration 0006. Registered at module scope so tests
// driving the routes get it too; re-registration replaces, never duplicates.
setScopeKinds({
  agentWorkflows: { key: (projectId) => `workflows:${projectId}`, resource: 'agent_schedules' },
});

export const proWorkflowRoutes = new Elysia({
  name: 'pro-workflows',
  detail: { tags: ['Workflows'] },
})
  .use(authContext)
  .use(guards)
  .macro({
    workflowRun: entityGuard('agent_schedules', 'Workflow run not found', (p) =>
      runProjectId(Number(p.runId)),
    ),
  })

  .get('/projects/:projectKey/workflows', ({ project }) => listWorkflows(project.id), {
    params: projectKeyParams,
    permission: ['agent_schedules', 'read'],
    response: { 200: t.Any(), ...accessErrors },
    detail: {
      summary: 'List the workflows of a project',
      description: 'Every workflow with its steps, ordered for the canvas. No paging.',
      ...mcpTool('list_agent_workflows'),
    },
  })

  .post(
    '/projects/:projectKey/workflows',
    async ({ project, body, user, set }) => {
      const created = await createWorkflow(project.id, body, requireUser(user).id);
      set.status = 201;
      return created;
    },
    {
      params: projectKeyParams,
      body: createWorkflowBody,
      permission: ['agent_schedules', 'create'],
      response: { 201: t.Any(), ...commonErrors },
      detail: {
        summary: 'Create a workflow',
        description:
          'Create a workflow and its chain of agent steps. Steps are chained in array order ' +
          'unless an entry names its own nextStepId.',
        ...mcpTool('create_agent_workflow'),
      },
    },
  )

  .get(
    '/projects/:projectKey/workflows/:workflowId',
    ({ project, params }) => getWorkflow(project.id, params.workflowId),
    {
      params: workflowParams,
      permission: ['agent_schedules', 'read'],
      response: { 200: t.Any(), ...accessErrors },
      detail: {
        summary: 'Read a workflow',
        description: 'One workflow with its steps.',
        ...mcpTool('get_agent_workflow'),
      },
    },
  )

  .patch(
    '/projects/:projectKey/workflows/:workflowId',
    ({ project, params, body }) => updateWorkflow(project.id, params.workflowId, body),
    {
      params: workflowParams,
      body: updateWorkflowBody,
      permission: ['agent_schedules', 'edit'],
      response: { 200: t.Any(), ...commonErrors },
      detail: {
        summary: 'Update a workflow',
        description:
          'Change the name, layout or availability. A steps array replaces the chain wholesale ' +
          'in one transaction; entries carrying an existing step id update it in place.',
      },
    },
  )

  .delete(
    '/projects/:projectKey/workflows/:workflowId',
    async ({ project, params }) => {
      await deleteWorkflow(project.id, params.workflowId);
      return noContent();
    },
    {
      params: workflowParams,
      permission: ['agent_schedules', 'delete'],
      response: { 204: t.Any(), ...accessErrors },
      detail: {
        summary: 'Delete a workflow',
        description:
          'Delete a workflow, its steps and its run history. Runs in flight finish their ' +
          'current step and then stop, as the rows they would advance are gone.',
      },
    },
  )

  .post(
    '/projects/:projectKey/workflows/:workflowId/run',
    async ({ project, params, body, user, set }) => {
      const run = await startWorkflowRun(
        project.id,
        params.workflowId,
        body.issueId,
        requireUser(user).id,
      );
      set.status = 201;
      return run;
    },
    {
      params: workflowParams,
      body: runWorkflowBody,
      permission: ['agent_schedules', 'create'],
      response: { 201: t.Any(), ...commonErrors },
      detail: {
        summary: 'Start a workflow run manually',
        description:
          'Queue the first step of the chain. Runs are independent: starting one never ' +
          'touches a run already in flight.',
        ...mcpTool('run_agent_workflow'),
      },
    },
  )

  .get(
    '/projects/:projectKey/workflows/:workflowId/runs',
    ({ project, params }) => listWorkflowRuns(project.id, params.workflowId),
    {
      params: workflowParams,
      permission: ['agent_schedules', 'read'],
      response: { 200: t.Any(), ...accessErrors },
      detail: {
        summary: 'List the runs of a workflow',
        description: 'Every run, newest first.',
        ...mcpTool('list_agent_workflow_runs'),
      },
    },
  )

  .get('/workflow-runs/:runId', ({ params }) => getWorkflowRun(params.runId), {
    params: workflowRunParams,
    workflowRun: 'read',
    response: { 200: t.Any(), ...accessErrors },
    detail: {
      summary: 'Read a workflow run',
      description:
        'The run with every round of every step: input, output, send-back notes, tokens, ' +
        'cost and duration.',
      ...mcpTool('get_agent_workflow_run'),
    },
  })

  // Cancel and resume ride on the run entity guard of the detail route. Cancel
  // is an edit of project automation; resume queues agent work, as starting a
  // run does, so it asks create.
  .post(
    '/workflow-runs/:runId/cancel',
    async ({ params, user }) => cancelWorkflowRun(params.runId, requireUser(user).id),
    {
      params: workflowRunParams,
      workflowRun: 'edit',
      response: { 200: t.Any(), ...commonErrors, ...errors(409) },
      detail: {
        summary: 'Cancel a workflow run',
        description:
          'Cancel the live agent runs of the run through the ordinary cancellation ' +
          'machinery and record who canceled. The run reads canceled once the engine ' +
          'processes the canceled agent run, within seconds. 409 when the run already ended.',
        ...mcpTool('cancel_agent_workflow_run'),
      },
    },
  )

  .post('/workflow-runs/:runId/resume', async ({ params }) => resumeWorkflowRun(params.runId), {
    params: workflowRunParams,
    workflowRun: 'create',
    response: { 200: t.Any(), ...commonErrors, ...errors(409) },
    detail: {
      summary: 'Resume a workflow run',
      description:
        'Requeue a finished run from its first unfinished step. Finished steps keep ' +
        "their results; the restart step's input is composed fresh, with the chain " +
        "predecessor's kept output fed again and the webhook payload repeated when the " +
        'first step restarts. 409 while the run is still running, and when nothing is ' +
        'unfinished.',
      ...mcpTool('resume_agent_workflow_run'),
    },
  })

  // The webhook secret arms the inbound trigger. It is answered by this route
  // alone, on generation and rotation; deleting it disarms the trigger.
  .post(
    '/projects/:projectKey/workflows/:workflowId/webhook-secret',
    ({ project, params }) => rotateWebhookSecret(project.id, params.workflowId),
    {
      params: workflowParams,
      permission: ['agent_schedules', 'edit'],
      response: { 200: t.Any(), ...commonErrors },
      detail: {
        summary: 'Generate or rotate the webhook secret of a workflow',
        description:
          'Arm the inbound webhook trigger, or rotate its secret. The secret is in this ' +
          'response alone; the trigger URL is POST /webhooks/workflow/<id>/<secret>. ' +
          'Rotating invalidates the old URL at once.',
      },
    },
  )

  .delete(
    '/projects/:projectKey/workflows/:workflowId/webhook-secret',
    async ({ project, params }) => {
      await clearWebhookSecret(project.id, params.workflowId);
      return noContent();
    },
    {
      params: workflowParams,
      permission: ['agent_schedules', 'edit'],
      response: { 204: t.Any(), ...commonErrors },
      detail: {
        summary: 'Disarm the webhook trigger of a workflow',
        description: 'Clear the webhook secret. The public route answers 401 from then on.',
      },
    },
  );
