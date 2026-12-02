import { Undo2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { BaseEdge, EdgeLabelRenderer, type EdgeProps } from '@xyflow/react';

// The review loop: it leaves and re-enters through the bottom of its steps, under
// the forward chain, with the send-back pill at the lowest point.
export default function WorkflowSendBackEdge({
  sourceX,
  sourceY,
  targetX,
  targetY,
  markerEnd,
}: EdgeProps) {
  const t = useTranslations('sections.workflows');
  const bottom = Math.max(sourceY, targetY) + 44;
  const path = `M ${sourceX} ${sourceY} V ${bottom} H ${targetX} V ${targetY}`;
  return (
    <>
      <BaseEdge
        path={path}
        markerEnd={markerEnd}
        style={{ stroke: 'var(--warning)', strokeWidth: 1.5, strokeDasharray: '6 4' }}
      />
      <EdgeLabelRenderer>
        <span
          className="nodrag nopan pointer-events-none absolute flex h-6 -translate-x-1/2 -translate-y-1/2 items-center gap-1.5 rounded-full border bg-card px-2.5 text-xs font-medium text-muted-foreground"
          style={{
            transform: `translate(-50%, -50%) translate(${(sourceX + targetX) / 2}px, ${bottom}px)`,
          }}
        >
          <Undo2 className="size-3 text-warning" />
          {t('sendBack')}
        </span>
      </EdgeLabelRenderer>
    </>
  );
}
