import { ReactFlowProvider } from '@xyflow/react';
import type { ProjectAgent } from '@/lib/api/endpoints/agents';
import type {
  AgentWorkflow,
  WorkflowRunStepState,
  WorkflowStep,
} from '@/lib/api/endpoints/proWorkflows';
import WorkflowCanvas from './WorkflowCanvas';
import WorkflowStepInspector from './WorkflowStepInspector';

const DOTS = {
  backgroundImage: 'radial-gradient(var(--border) 1px, transparent 1px)',
  backgroundSize: '16px 16px',
};

export default function WorkflowEditorStage({
  projectKey,
  workflow,
  agents,
  stepStates,
  running,
  canEdit,
  selectedStep,
  onSelectStep,
}: {
  projectKey: string;
  workflow: AgentWorkflow;
  agents: ProjectAgent[];
  stepStates: Map<number, WorkflowRunStepState>;
  running: boolean;
  canEdit: boolean;
  selectedStep: WorkflowStep | null;
  onSelectStep: (stepId: number | null) => void;
}) {
  return (
    <div className="relative min-h-0 flex-1 bg-sidebar" style={DOTS}>
      <ReactFlowProvider>
        <WorkflowCanvas
          key={workflow.id}
          projectKey={projectKey}
          workflow={workflow}
          agents={agents}
          stepStates={stepStates}
          running={running}
          canEdit={canEdit}
          onSelectStep={onSelectStep}
        />
      </ReactFlowProvider>
      {selectedStep && canEdit && (
        <WorkflowStepInspector
          projectKey={projectKey}
          workflow={workflow}
          step={selectedStep}
          agents={agents}
          onClose={() => onSelectStep(null)}
        />
      )}
    </div>
  );
}
