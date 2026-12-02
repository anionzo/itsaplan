import { useEffect, useMemo, useRef } from 'react';
import { useEdgesState, useNodesState, useReactFlow } from '@xyflow/react';
import { useTranslations } from 'next-intl';
import type { ProjectAgent } from '@/lib/api/endpoints/agents';
import type { AgentWorkflow, WorkflowRunStepState } from '@/lib/api/endpoints/proWorkflows';
import WorkflowSendBackEdge from '../components/WorkflowSendBackEdge';
import WorkflowStepNode from '../components/WorkflowStepNode';
import WorkflowTriggerNode from '../components/WorkflowTriggerNode';
import {
  positionsFromLayout,
  workflowEdges,
  workflowNodes,
  type WorkflowCanvasNode,
} from '../utils/workflowCanvas';
import { useWorkflowLayoutAutosave } from './useWorkflowLayoutAutosave';

// React Flow node state plus the projection from workflow data. Existing node
// positions win over the saved layout while syncing, so a server refetch never
// moves a box the user just dragged.
export function useWorkflowCanvasState(
  projectKey: string,
  workflow: AgentWorkflow,
  agents: ProjectAgent[],
  stepStates: Map<number, WorkflowRunStepState>,
  running: boolean,
  canEdit: boolean,
) {
  const t = useTranslations('sections.workflows');
  const nodeTypes = useMemo(
    () => ({ workflowTrigger: WorkflowTriggerNode, workflowStep: WorkflowStepNode }),
    [],
  );
  const edgeTypes = useMemo(() => ({ workflowSendBack: WorkflowSendBackEdge }), []);
  const initialNodes = workflowNodes(
    workflow,
    agents,
    positionsFromLayout(workflow),
    stepStates,
    running,
    t('unknownAgent'),
    t('manualTrigger'),
  ) as WorkflowCanvasNode[];
  const [nodes, setNodes, onNodesChange] = useNodesState<WorkflowCanvasNode>(initialNodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState(workflowEdges(workflow, stepStates));
  const saveStatus = useWorkflowLayoutAutosave(projectKey, workflow.id, nodes, canEdit);
  const reactFlow = useReactFlow();
  const nodeCount = useRef(nodes.length);

  useEffect(() => {
    if (nodeCount.current === nodes.length) return;
    nodeCount.current = nodes.length;
    const frame = requestAnimationFrame(() => {
      void reactFlow.fitView({ maxZoom: 1, padding: 0.25 });
    });
    return () => cancelAnimationFrame(frame);
  }, [nodes.length, reactFlow]);

  useEffect(() => {
    setNodes((current) => {
      const positions = positionsFromLayout(workflow);
      for (const node of current) positions[node.id] = node.position;
      return workflowNodes(
        workflow,
        agents,
        positions,
        stepStates,
        running,
        t('unknownAgent'),
        t('manualTrigger'),
      ) as WorkflowCanvasNode[];
    });
    setEdges(workflowEdges(workflow, stepStates));
  }, [workflow, agents, stepStates, running, setNodes, setEdges, t]);

  return { nodes, edges, nodeTypes, edgeTypes, onNodesChange, onEdgesChange, saveStatus };
}
