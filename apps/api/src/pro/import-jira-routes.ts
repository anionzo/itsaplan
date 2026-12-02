import { Elysia, t } from 'elysia';
import { authContext } from '#shared/auth-context';
import { guards } from '#shared/guards';
import { requireUser } from '#shared/access';
import { commonErrors, errors } from '#shared/responses';
import { ImportJobResponse } from '#modules/import-export/model';
import { createJiraImportJob, previewJiraStates, testJiraConnection } from './import-jira';

// The Jira import routes: test a credential, preview a project's states, create a
// job. The generic job list/pause/resume/cancel of modules/import-export serves
// every source, so only the source-specific routes live here.
const stateCategory = t.UnionEnum(['backlog', 'unstarted', 'started', 'completed', 'canceled']);

// Cloud sends host+email+apiToken, Data Center baseUrl+pat; jiraJobFields validates
// the pairing. The credential fields themselves are optional in the schema so one
// body type serves both shapes — a missing half fails validation with a 400.
const credentialFields = {
  host: t.Optional(t.String({ description: 'Cloud origin, https://your-domain.atlassian.net.' })),
  email: t.Optional(t.String()),
  apiToken: t.Optional(t.String()),
  baseUrl: t.Optional(t.String({ description: 'Data Center instance origin.' })),
  pat: t.Optional(t.String({ description: 'Data Center personal access token.' })),
};

const jiraConnectionBody = t.Object(credentialFields);

const jiraPreviewBody = t.Object({
  ...credentialFields,
  jiraProjectKey: t.String({ minLength: 1 }),
});

const createJiraJobBody = t.Object({
  source: t.Literal('jira'),
  ...credentialFields,
  jiraProjectKey: t.String({ minLength: 1 }),
  epicsAsInitiatives: t.Optional(
    t.Boolean({ description: 'Import epics as initiatives. Defaults to true.' }),
  ),
  memberMap: t.Optional(
    t.Record(t.String(), t.String(), {
      description: 'Jira accountId -> itsaplan user id of the project member it matches.',
    }),
  ),
  unmatchedUserPolicy: t.Optional(t.UnionEnum(['unassigned', 'skip'])),
});

export const proJiraImportRoutes = new Elysia({
  name: 'pro-jira-import',
  detail: { tags: ['Import/Export'] },
})
  .use(authContext)
  .use(guards)

  .post(
    '/projects/:projectKey/import-jobs/jira-test-connection',
    ({ body }) => testJiraConnection({ source: 'jira', jiraProjectKey: '', ...body }),
    {
      permission: ['import_export', 'create'],
      body: jiraConnectionBody,
      response: {
        200: t.Object({
          projects: t.Array(t.Object({ key: t.String(), name: t.String() })),
        }),
        ...commonErrors,
        ...errors(502),
      },
      detail: {
        summary: 'Test a Jira credential',
        description:
          'Validate a Jira Cloud email + API token or a Data Center base URL + PAT live, ' +
          'without storing anything. Returns the projects it can see, to pick what to import.',
      },
    },
  )

  .post(
    '/projects/:projectKey/import-jobs/jira-preview',
    ({ body }) => previewJiraStates({ source: 'jira', ...body }),
    {
      permission: ['import_export', 'create'],
      body: jiraPreviewBody,
      response: {
        200: t.Object({
          states: t.Array(t.Object({ id: t.String(), name: t.String(), category: stateCategory })),
        }),
        ...commonErrors,
        ...errors(502),
      },
      detail: {
        summary: 'Preview a Jira project before importing it',
        description:
          "Fetch the project's workflow statuses, each with the category itsaplan would " +
          'automatically map it to, for review before a job is created.',
      },
    },
  )

  .post(
    '/projects/:projectKey/import-jobs/jira',
    ({ project, body, user, set }) => {
      set.status = 201;
      return createJiraImportJob(project.id, requireUser(user).id, body, {
        unmatchedUserPolicy: body.unmatchedUserPolicy,
      });
    },
    {
      permission: ['import_export', 'create'],
      body: createJiraJobBody,
      response: { 201: ImportJobResponse, ...commonErrors },
      detail: {
        summary: 'Create a Jira import job',
        description: 'Encrypt and store the credential and leave the job pending for the worker.',
      },
    },
  );
