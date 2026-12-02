'use client';

import { useMemo, useState } from 'react';
import type { ProjectAgent } from '@/lib/api/endpoints/agents';
import type { ProjectDetail } from '@/lib/api/endpoints/projects';
import type { AgentWorkflow } from '@/lib/api/endpoints/proWorkflows';
import { usePermissions } from '@/hooks/usePermissions';
import { useWorkflowEditorActions } from '../hooks/useWorkflowEditorActions';
import { useWorkflowRunChoice, useWorkflowStepChoice } from '../hooks/useWorkflowRunSelection';
import {
  useProWorkflowLiveRefresh,
  useProWorkflowRunQuery,
  useProWorkflowRunsQuery,
} from '../services/workflows.service';
import { latestStepStates } from '../utils/workflowCanvas';
import WorkflowEditorHeader from './WorkflowEditorHeader';
import WorkflowEditorStage from './WorkflowEditorStage';
import WorkflowRunDock, { type WorkflowDockSide } from './WorkflowRunDock';

export default function WorkflowEditorBody({
  project,
  agents,
  workflow,
  onBack,
}: {
  project: ProjectDetail;
  agents: ProjectAgent[];
  workflow: AgentWorkflow;
  onBack: () => void;
}) {
  const projectKey = project.project.ref;
  const workflowId = workflow.id;
  const runsQuery = useProWorkflowRunsQuery(projectKey, workflowId);
  const { can } = usePermissions(project);
  const [dockOpen, setDockOpen] = useState(true);
  const [dockSide, setDockSide] = useState<WorkflowDockSide>('bottom');
  const runChoice = useWorkflowRunChoice(runsQuery.data);
  const runQuery = useProWorkflowRunQuery(runChoice.selectedRunId);
  const run = runQuery.data;
  const stepChoice = useWorkflowStepChoice(run);
  useProWorkflowLiveRefresh(project.project.id, projectKey, workflowId, runChoice.selectedRunId);
  const actions = useWorkflowEditorActions(
    projectKey,
    workflowId,
    workflow,
    agents,
    stepChoice.setSelectedStepId,
    (runId) => {
      runChoice.setSelectedRunId(runId);
      setDockOpen(true);
    },
  );

  const canEdit = can('agent_schedules', 'edit');
  const canRun = can('agent_schedules', 'create');
  const stepStates = useMemo(() => latestStepStates(run), [run]);
  const selectedStep = workflow.steps.find((step) => step.id === stepChoice.selectedStepId) ?? null;

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <WorkflowEditorHeader
        name={workflow.name}
        canEdit={canEdit && agents.length > 0}
        canRun={canRun && workflow.enabled && workflow.steps.length > 0}
        busy={actions.busy}
        dockOpen={dockOpen}
        onBack={onBack}
        onAddStep={() => void actions.addStep()}
        onRun={() => void actions.startRun()}
        onOpenDock={() => setDockOpen(true)}
      />
      <div
        className={
          dockOpen && dockSide === 'right' ? 'flex min-h-0 flex-1' : 'flex min-h-0 flex-1 flex-col'
        }
      >
        <WorkflowEditorStage
          projectKey={projectKey}
          workflow={workflow}
          agents={agents}
          stepStates={stepStates}
          running={run?.status === 'running'}
          canEdit={canEdit}
          selectedStep={selectedStep}
          onSelectStep={stepChoice.setSelectedStepId}
        />
        {dockOpen && (
          <WorkflowRunDock
            side={dockSide}
            runs={runsQuery.data ?? []}
            run={run}
            selectedRunId={runChoice.selectedRunId}
            selectedRunStepId={stepChoice.selectedRunStepId}
            projectRef={projectKey}
            onSelectRun={runChoice.setSelectedRunId}
            onSelectRunStep={stepChoice.setSelectedRunStepId}
            onSideChange={setDockSide}
            onClose={() => setDockOpen(false)}
          />
        )}
      </div>
    </div>
  );
}
