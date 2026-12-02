import { useTranslations } from 'next-intl';
import type { ProjectAgent } from '@/lib/api/endpoints/agents';
import type { AgentWorkflow } from '@/lib/api/endpoints/proWorkflows';
import { useRunProWorkflow, useUpdateProWorkflow } from '../services/workflows.service';
import { chainPayload } from '../utils/workflowCanvas';

// Chain mutations owned by the editor toolbar. Adding appends through the same
// wholesale replacement payload as the inspector; running opens the dock on the
// run the API issued.
export function useWorkflowEditorActions(
  projectKey: string,
  workflowId: number,
  workflow: AgentWorkflow,
  agents: ProjectAgent[],
  onStepAdded: (stepId: number) => void,
  onRunStarted: (runId: number) => void,
) {
  const t = useTranslations('sections.workflows');
  const update = useUpdateProWorkflow(projectKey);
  const runWorkflow = useRunProWorkflow(projectKey);

  const addStep = async () => {
    const agent = agents[0];
    if (!agent) return;
    const steps = [
      ...chainPayload(workflow.steps),
      {
        agentId: agent.id,
        name: t('defaultStepName', { number: workflow.steps.length + 1 }),
        prompt: '',
      },
    ];
    const updated = await update.mutateAsync({ workflowId, patch: { steps } });
    const added = updated.steps.at(-1);
    if (added) onStepAdded(added.id);
  };

  const startRun = async () => {
    const started = await runWorkflow.mutateAsync(workflowId);
    onRunStarted(started.runId);
  };

  return {
    busy: update.isPending || runWorkflow.isPending,
    addStep,
    startRun,
  };
}
