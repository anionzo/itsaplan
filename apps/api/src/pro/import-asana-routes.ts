import { Elysia, t } from 'elysia';
import { authContext } from '#shared/auth-context';
import { guards } from '#shared/guards';
import { requireUser } from '#shared/access';
import { commonErrors, errors } from '#shared/responses';
import { ImportJobResponse } from '#modules/import-export/model';
import { createAsanaImportJob, previewAsanaStates, testAsanaConnection } from './import-asana';

// The Asana import routes: test a token, preview a project's states, create a job.
// The generic job list/pause/resume/cancel of modules/import-export serves every
// source, so only the source-specific routes live here.
const stateCategory = t.UnionEnum(['backlog', 'unstarted', 'started', 'completed', 'canceled']);

const asanaConnectionBody = t.Object({
  pat: t.String({ minLength: 1, description: 'Asana personal access token.' }),
});

const asanaPreviewBody = t.Object({
  pat: t.String({ minLength: 1 }),
  projectGid: t.String({ minLength: 1 }),
});

const createAsanaJobBody = t.Object({
  source: t.Literal('asana'),
  pat: t.String({ minLength: 1 }),
  asanaProjectGid: t.String({ minLength: 1 }),
  sectionsAs: t.UnionEnum(['labels', 'initiatives'], {
    description: 'Whether the project sections import as labels or initiatives.',
  }),
  memberMap: t.Optional(
    t.Record(t.String(), t.String(), {
      description: 'Asana user gid -> itsaplan user id of the project member it matches.',
    }),
  ),
  unmatchedUserPolicy: t.Optional(t.UnionEnum(['unassigned', 'skip'])),
});

export const proAsanaImportRoutes = new Elysia({
  name: 'pro-asana-import',
  detail: { tags: ['Import/Export'] },
})
  .use(authContext)
  .use(guards)

  .post(
    '/projects/:projectKey/import-jobs/asana-test-connection',
    ({ body }) => testAsanaConnection(body.pat),
    {
      permission: ['import_export', 'create'],
      body: asanaConnectionBody,
      response: {
        200: t.Object({
          workspaces: t.Array(
            t.Object({
              gid: t.String(),
              name: t.String(),
              projects: t.Array(
                t.Object({ gid: t.String(), name: t.String(), archived: t.Boolean() }),
              ),
            }),
          ),
        }),
        ...commonErrors,
        ...errors(502),
      },
      detail: {
        summary: 'Test an Asana token',
        description:
          'Validate an Asana personal access token live, without storing anything. Returns ' +
          'the workspaces it can see, each with its projects, to pick what to import from.',
      },
    },
  )

  .post(
    '/projects/:projectKey/import-jobs/asana-preview',
    ({ body }) => previewAsanaStates(body.pat, body.projectGid),
    {
      permission: ['import_export', 'create'],
      body: asanaPreviewBody,
      response: {
        200: t.Object({
          states: t.Array(t.Object({ id: t.String(), name: t.String(), category: stateCategory })),
        }),
        ...commonErrors,
        ...errors(502),
      },
      detail: {
        summary: 'Preview an Asana project before importing it',
        description:
          "Fetch the project's sections, each with the category itsaplan would automatically " +
          'map it to, for review before a job is created.',
      },
    },
  )

  .post(
    '/projects/:projectKey/import-jobs/asana',
    ({ project, body, user, set }) => {
      set.status = 201;
      return createAsanaImportJob(project.id, requireUser(user).id, body, {
        unmatchedUserPolicy: body.unmatchedUserPolicy,
      });
    },
    {
      permission: ['import_export', 'create'],
      body: createAsanaJobBody,
      response: { 201: ImportJobResponse, ...commonErrors },
      detail: {
        summary: 'Create an Asana import job',
        description: 'Encrypt and store the token and leave the job pending for the worker.',
      },
    },
  );
