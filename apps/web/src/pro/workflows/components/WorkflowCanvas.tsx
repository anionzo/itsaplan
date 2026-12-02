'use client';

import { Controls, Panel, ReactFlow, type Node } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { useTranslations } from 'next-intl';
import type { ProjectAgent } from '@/lib/api/endpoints/agents';
import type { AgentWorkflow, WorkflowRunStepState } from '@/lib/api/endpoints/proWorkflows';
import { cn } from '@/lib/utils';
import { useWorkflowCanvasState } from '../hooks/useWorkflowCanvasState';

const CAPTION =
  'pointer-events-none absolute top-3 z-10 flex items-center gap-3 text-[11px] font-medium tracking-[0.14em] whitespace-nowrap text-muted-foreground uppercase after:h-px after:w-16 after:bg-border';

const SAVE_KEYS = {
  saved: 'saveSaved',
  unsaved: 'saveUnsaved',
  saving: 'saveSaving',
  error: 'saveError',
} as const;

// The editable workflow graph. React Flow owns drag and selection interactions;
// the step order itself is workflow data, not edge data, and is edited in the
// inspector. Positions are the only part autosaved from this component.
export default function WorkflowCanvas({
  projectKey,
  workflow,
  agents,
  stepStates,
  running,
  canEdit,
  onSelectStep,
}: {
  projectKey: string;
  workflow: AgentWorkflow;
  agents: ProjectAgent[];
  stepStates: Map<number, WorkflowRunStepState>;
  running: boolean;
  canEdit: boolean;
  onSelectStep: (stepId: number | null) => void;
}) {
  const t = useTranslations('sections.workflows');
  const flow = useWorkflowCanvasState(projectKey, workflow, agents, stepStates, running, canEdit);

  const clickNode = (_event: unknown, node: Node) => {
    const stepId = typeof node.data.stepId === 'number' ? node.data.stepId : null;
    onSelectStep(stepId);
  };

  return (
    <div className="relative h-full min-h-[320px] w-full" dir="ltr">
      <p className={cn(CAPTION, 'start-4')}>{t('triggers')}</p>
      <p className={cn(CAPTION, 'start-[34%]')}>{t('steps')}</p>
      <ReactFlow
        nodes={flow.nodes}
        edges={flow.edges}
        nodeTypes={flow.nodeTypes}
        edgeTypes={flow.edgeTypes}
        onNodesChange={flow.onNodesChange}
        onEdgesChange={flow.onEdgesChange}
        onNodeClick={clickNode}
        onPaneClick={() => onSelectStep(null)}
        nodesDraggable={canEdit}
        nodesConnectable={false}
        deleteKeyCode={null}
        fitView
        fitViewOptions={{ maxZoom: 1, padding: 0.25 }}
        colorMode="light"
        proOptions={{ hideAttribution: true }}
      >
        <Controls />
        <Panel position="bottom-right" className="text-xs text-muted-foreground">
          {t(SAVE_KEYS[flow.saveStatus])}
        </Panel>
      </ReactFlow>
    </div>
  );
}
