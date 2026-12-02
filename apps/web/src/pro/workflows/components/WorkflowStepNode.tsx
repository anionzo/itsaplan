import { Bot } from 'lucide-react';
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import { cn } from '@/lib/utils';
import WorkflowStatusIcon from './WorkflowStatusIcon';
import type { WorkflowStepNodeData } from '../utils/workflowCanvas';

type StepNode = Node<WorkflowStepNodeData, 'workflowStep'>;

// One agent step. The running state owns the ring-colored border even when the
// node is not selected, matching the workflow preview's live canvas state.
export default function WorkflowStepNode({ data, selected }: NodeProps<StepNode>) {
  return (
    <div
      className={cn(
        'h-[76px] w-[220px] rounded-[10px] border bg-card px-3 py-2.5 shadow-xs',
        (selected || data.state === 'running') && 'border-ring',
      )}
    >
      <Handle type="target" position={Position.Left} className="!size-2 !bg-muted-foreground" />
      <Handle type="source" position={Position.Right} className="!size-2 !bg-muted-foreground" />
      <Handle
        type="target"
        position={Position.Bottom}
        id="back-target"
        className="!size-2 !opacity-0"
      />
      <Handle
        type="source"
        position={Position.Bottom}
        id="back-source"
        className="!size-2 !opacity-0"
      />
      <div className="flex items-center gap-2">
        <span className="grid size-6 shrink-0 place-items-center rounded-full bg-muted text-muted-foreground">
          <Bot className="size-3.5" />
        </span>
        <div className="min-w-0 flex-1">
          <p dir="auto" className="truncate text-sm font-medium">
            {data.name}
          </p>
          <p dir="auto" className="mt-0.5 truncate text-xs text-muted-foreground">
            {data.agentName}
          </p>
        </div>
        {data.state && <WorkflowStatusIcon state={data.state} />}
      </div>
      <div className="mt-3 h-2.5 w-3/4 rounded-full bg-muted/70" />
    </div>
  );
}
