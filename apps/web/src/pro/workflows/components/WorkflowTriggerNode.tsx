import { CircleDot, Play } from 'lucide-react';
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import { cn } from '@/lib/utils';
import type { WorkflowTriggerNodeData } from '../utils/workflowCanvas';

type TriggerNode = Node<WorkflowTriggerNodeData, 'workflowTrigger'>;

// The v1 trigger card is static: manual runs are the only trigger M1 knows, and
// trigger configuration arrives with its own milestone. It still carries a source
// handle so the chain reads trigger → first step.
export default function WorkflowTriggerNode({ data }: NodeProps<TriggerNode>) {
  return (
    <div
      className={cn(
        'h-[76px] w-[236px] rounded-[10px] border bg-card p-3 shadow-xs',
        data.active && 'border-ring',
      )}
    >
      <Handle type="source" position={Position.Right} className="!size-2 !bg-muted-foreground" />
      <div className="flex items-center justify-between gap-3">
        <span className="text-xs font-medium text-muted-foreground">{data.label}</span>
        <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <i className="size-[7px] rounded-full bg-green-500" />
          <CircleDot className="size-3.5" />
        </span>
      </div>
      <div className="mt-3.5 flex items-center gap-2 text-sm font-medium">
        <span className="grid size-6 place-items-center rounded-full bg-muted text-muted-foreground">
          <Play className="size-3" />
        </span>
        {data.label}
      </div>
    </div>
  );
}
