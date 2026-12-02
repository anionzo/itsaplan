import { t } from 'elysia';

// A step of the chain. `id` names an existing step to keep in a wholesale
// replacement; steps are ordered by their place in the array. `nextStepId` and
// `sendBackStepId` reference steps of the same workflow; a step without an
// explicit next links to the following array entry, so a linear chain needs
// no ids at all.
export const workflowStepBody = t.Object({
  id: t.Optional(t.Number()),
  agentId: t.Nullable(t.Number()),
  name: t.String({ minLength: 1, maxLength: 200 }),
  prompt: t.Optional(t.String({ maxLength: 20000 })),
  nextStepId: t.Optional(t.Nullable(t.Number())),
  sendBackStepId: t.Optional(t.Nullable(t.Number())),
});

export const createWorkflowBody = t.Object({
  name: t.String({ minLength: 1, maxLength: 200 }),
  enabled: t.Optional(t.Boolean()),
  layout: t.Optional(t.Any()),
  // Automatic triggers. `cron` is a five-field cron in UTC, null clears it;
  // `triggerEvents` names the issue events that start a run per issue, out of
  // the set the issue-event schedules use.
  cron: t.Optional(t.Nullable(t.String({ maxLength: 100 }))),
  triggerEvents: t.Optional(t.Array(t.String(), { maxItems: 4 })),
  steps: t.Array(workflowStepBody, { maxItems: 50 }),
});

export const updateWorkflowBody = t.Partial(createWorkflowBody);

export const runWorkflowBody = t.Object({
  issueId: t.Optional(t.Number()),
});

export const workflowParams = t.Object({
  projectKey: t.String(),
  workflowId: t.Numeric(),
});

export const workflowRunParams = t.Object({
  runId: t.Numeric(),
});
