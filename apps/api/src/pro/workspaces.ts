import { Elysia, t } from 'elysia';
import { requireUser } from '#shared/access';
import { authContext } from '#shared/auth-context';
import { guards } from '#shared/guards';
import { noContent } from '#shared/http';
import { errors } from '#shared/responses';
import { WorkspaceResponse, addManagerBody, workspaceParams } from '#modules/workspaces/model';
import { createOwnWorkspace, getWorkspace, transferWorkspace } from '#modules/workspaces/service';

// The routes CE leaves unmounted: createOwnWorkspace and transferWorkspace are complete
// in the core service, an edition that offers them mounts them here (see the comment on
// workspaceRoutes). Any person may create; workspaceCreation in the service decides
// (agents never, personalWorkspaces off refuses non-god, the owned limit).
export const proWorkspaceRoutes = new Elysia({
  name: 'pro-workspaces',
  detail: { tags: ['Workspaces'] },
})
  .use(authContext)
  .use(guards)

  .post(
    '/workspaces',
    async ({ user, body, set }) => {
      const id = await createOwnWorkspace(requireUser(user), body.name);
      set.status = 201;
      return getWorkspace(id, 'owner');
    },
    {
      body: t.Object({
        name: t.String({ minLength: 1, maxLength: 60, description: 'The workspace name.' }),
      }),
      response: { 201: WorkspaceResponse, ...errors(400, 401, 403, 409) },
      detail: {
        summary: 'Create a workspace',
        description:
          'Create a workspace of your own. You become its owner. Refused for an agent bot, ' +
          'while the instance keeps workspaces to its owner, or at the owned-workspace limit.',
      },
    },
  )

  .post(
    '/workspaces/:workspaceId/transfer',
    async ({ standing, body }) => {
      await transferWorkspace(standing.workspaceId, standing.userId, body.userId);
      return noContent();
    },
    {
      workspaceOwner: true,
      params: workspaceParams,
      body: addManagerBody,
      response: { 204: t.Void(), ...errors(400, 401, 403, 404, 409) },
      detail: {
        summary: 'Transfer a workspace',
        description:
          'Hand the workspace you own to one of its admins. You stay on as an admin. ' +
          'The target must already be an admin of the workspace.',
      },
    },
  );
