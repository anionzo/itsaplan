# Agent workflows

Pro spec (the flagship — v1.10.0+ upstream): multi-agent pipelines — "Agents that hand
work to each other."
- **Canvas editor** in project AI Team section: draw a chain of agents as steps; a step
  can **send work back** to an earlier agent for another pass (review/fix loops).
  Example: Writer drafts → Reviewer checks → send back for fixes / done / fail.
- **Triggers**: issue event, cron, a person (manual), or a **webhook request**.
- **Runs**: live cost and tokens so far, step states (running/done/failed), run history.
  Cancel a run (stops its steps' agent runs, records who canceled); **resume a canceled
  run — finished steps keep their results**.
- **Permissions**: dedicated `agent_workflows` permission — a role can run workflows
  without access to agent keys. Agents can run workflows if given the "Run workflows"
  action plus a role that can edit workflows.
- MCP clients can create and run workflows; `agent_workflow_run.finished` webhook event.
- Canvas UX: orthogonal edge routing, folding panels, run-history dock (right or bottom)
  with 3 columns — run list, run detail (cost/tokens so far), step detail (tokens, cost,
  took, "What it got", "What it returned", task, send-back notes, round, full log).

UI spec sources: `apps/web/src/features/settings/components/workflows/` — read
`SettingsWorkflowsPreview.tsx` + Stage/RunList/Run/RunStep/Step/Edges files. Onboarding
workflows slide describes the same.

## What CE has

- The slot: project settings section after 'schedules' — `{ slug: 'workflows',
  icon: Workflow, resource: 'agent_schedules', group: 'ai-team' }` — mounts at
  `/:team/:projectKey/agents/workflows` via the extra-section catch-all.
- Schedule extension seam (`setScheduleTypes` + `options` jsonb) — a workflow trigger
  can be modeled as schedule types; or workflows as their own entity using the same
  `queueScheduleRuns` machinery.
- Run queue: full `agent_run` machinery with leases, deferral, cancellation.
- Agent-to-agent delegation exists in some form (agents mention/delegate — verify in
  docs/dev/agents.md) — the chaining primitive.
- Permission seam: `setPermissionExtensions` for the `agent_workflows` resource.
- Webhook seam: `setWebhookEvents` + `emitExtensionWebhookEvent` for
  `agent_workflow_run.finished`.
- Copy seam: `setCopySections` so project copy/templates carry workflows.

## Implementation plan (draft — the biggest feature, deserves its own design doc)

1. Data model: `agent_workflow` (project, name, definition jsonb — steps+edges),
   `agent_workflow_run` (status, trigger, cost tokens so far), `agent_workflow_run_step`
   (step state, round, input/output refs, agent_run link). Work item context passed
   between steps.
2. Execution engine: a supervisor (in api, like the internal-agent poller) that advances
   run steps — queueing agent runs per step, interpreting step output (done / send-back /
   fail) — the output contract is the crux: how does a step decide send-back vs done?
   Structured output or a tool the step agent calls. Needs design.
3. Triggers: manual (run button + API/MCP), cron (schedule types), issue events (the
   schedules feature's types), webhook endpoint per workflow.
4. Cancel/resume semantics per spec.
5. Canvas editor: check for existing graph library in deps (xyflow/reactflow?) — the
   preview edges component suggests custom SVG; evaluate xyflow.
6. MCP + webhook event + permission extension + copy section — the four integrations.

## Effort estimate

Very large — multi-week. Build last; by then the team knows agents/schedules deeply.
Consider a v1 scoped to linear chains (no send-back loops) to halve the work.
