import { MarkerType, type Edge, type Node } from '@xyflow/react';
import type { ProjectAgent } from '@/lib/api/endpoints/agents';
import type {
  AgentWorkflow,
  WorkflowLayout,
  WorkflowRunDetail,
  WorkflowRunStepState,
  WorkflowStep,
  WorkflowStepInput,
} from '@/lib/api/endpoints/proWorkflows';

export const WORKFLOW_TRIGGER_NODE = 'workflow-trigger';
export const workflowStepNodeId = (stepId: number) => `step-${stepId}`;

export type WorkflowTriggerNodeData = {
  active: boolean;
  label: string;
} & Record<string, unknown>;

export type WorkflowStepNodeData = {
  stepId: number;
  name: string;
  agentName: string;
  state?: WorkflowRunStepState;
} & Record<string, unknown>;

export type WorkflowCanvasNode = Node<WorkflowTriggerNodeData | WorkflowStepNodeData>;

export type CanvasPositions = Record<string, { x: number; y: number }>;

function point(value: unknown): { x: number; y: number } | null {
  if (typeof value !== 'object' || value == null) return null;
  const row = value as { x?: unknown; y?: unknown };
  return typeof row.x === 'number' && typeof row.y === 'number' ? { x: row.x, y: row.y } : null;
}

// The persisted layout is intentionally small: positions by React Flow node id.
// Anything else a future trigger editor adds passes through untouched by the API,
// but this editor only reads and writes this shape.
export function positionsFromLayout(workflow: AgentWorkflow): CanvasPositions {
  const layout = (workflow.layout ?? {}) as WorkflowLayout;
  const positions: CanvasPositions = {};
  const trigger = point(layout.trigger);
  positions[WORKFLOW_TRIGGER_NODE] = trigger ?? { x: 0, y: 112 };
  workflow.steps.forEach((step, index) => {
    const id = workflowStepNodeId(step.id);
    positions[id] = point(layout.nodes?.[id]) ?? { x: 380 + index * 250, y: 110 };
  });
  return positions;
}

export function layoutFromNodes(nodes: WorkflowCanvasNode[]): WorkflowLayout {
  const layout: WorkflowLayout = {};
  const stepPositions: CanvasPositions = {};
  for (const node of nodes) {
    const position = { x: Math.round(node.position.x), y: Math.round(node.position.y) };
    if (node.id === WORKFLOW_TRIGGER_NODE) layout.trigger = position;
    else stepPositions[node.id] = position;
  }
  layout.nodes = stepPositions;
  return layout;
}

export function workflowNodes(
  workflow: AgentWorkflow,
  agents: ProjectAgent[],
  positions: CanvasPositions,
  states: Map<number, WorkflowRunStepState>,
  running: boolean,
  unknownAgent: string,
  triggerLabel: string,
): WorkflowCanvasNode[] {
  const agentNames = new Map(agents.map((agent) => [agent.id, agent.name]));
  return [
    {
      id: WORKFLOW_TRIGGER_NODE,
      type: 'workflowTrigger',
      position: positions[WORKFLOW_TRIGGER_NODE] ?? { x: 0, y: 112 },
      data: { active: running, label: triggerLabel },
    },
    ...workflow.steps.map((step, index) => ({
      id: workflowStepNodeId(step.id),
      type: 'workflowStep',
      position: positions[workflowStepNodeId(step.id)] ?? { x: 380 + index * 250, y: 110 },
      data: {
        stepId: step.id,
        name: step.name,
        agentName:
          step.agentId == null ? unknownAgent : (agentNames.get(step.agentId) ?? unknownAgent),
        state: states.get(step.id),
      },
    })),
  ];
}

const arrow = (color: string) => ({
  type: MarkerType.ArrowClosed,
  width: 14,
  height: 14,
  color,
});

export function workflowEdges(
  workflow: AgentWorkflow,
  states: Map<number, WorkflowRunStepState>,
): Edge[] {
  const edges: Edge[] = [];
  const first = workflow.steps[0];
  if (first) {
    edges.push({
      id: `trigger-${first.id}`,
      source: WORKFLOW_TRIGGER_NODE,
      target: workflowStepNodeId(first.id),
      type: 'smoothstep',
      style: { stroke: 'var(--muted-foreground)', strokeWidth: 1.5, strokeDasharray: '5 6' },
      markerEnd: arrow('var(--muted-foreground)'),
    });
  }
  for (const step of workflow.steps) {
    if (step.nextStepId != null) {
      const live = states.get(step.nextStepId) === 'running';
      edges.push({
        id: `next-${step.id}-${step.nextStepId}`,
        source: workflowStepNodeId(step.id),
        target: workflowStepNodeId(step.nextStepId),
        type: 'smoothstep',
        style: live
          ? { stroke: 'var(--foreground)', strokeWidth: 2 }
          : { stroke: 'var(--muted-foreground)', strokeWidth: 1.5, opacity: 0.7 },
        markerEnd: arrow(live ? 'var(--foreground)' : 'var(--muted-foreground)'),
      });
    }
    if (step.sendBackStepId != null) {
      edges.push({
        id: `back-${step.id}-${step.sendBackStepId}`,
        source: workflowStepNodeId(step.id),
        target: workflowStepNodeId(step.sendBackStepId),
        sourceHandle: 'back-source',
        targetHandle: 'back-target',
        type: 'workflowSendBack',
        markerEnd: arrow('var(--warning)'),
      });
    }
  }
  return edges;
}

// Array order is the chain: the API links every entry to the next one unless an
// explicit nextStepId is sent, which this editor never needs.
export function chainPayload(steps: WorkflowStep[]): WorkflowStepInput[] {
  return steps.map((step) => ({
    id: step.id,
    agentId: step.agentId!,
    name: step.name,
    prompt: step.prompt,
    sendBackStepId: step.sendBackStepId,
  }));
}

export function latestStepStates(
  run: WorkflowRunDetail | undefined,
): Map<number, WorkflowRunStepState> {
  const states = new Map<number, WorkflowRunStepState>();
  for (const step of run?.steps ?? []) states.set(step.stepId, step.state);
  return states;
}
