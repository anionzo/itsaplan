import type { WorkflowRunSummary } from '@/lib/api/endpoints/proWorkflows';
import { cn } from '@/lib/utils';
import WorkflowRunStatusIcon from './WorkflowRunStatusIcon';
import { formatTime } from '../utils/workflowFormat';

export default function WorkflowRunRow({
  run,
  open,
  locale,
  label,
  onSelect,
}: {
  run: WorkflowRunSummary;
  open: boolean;
  locale: string;
  label: string;
  onSelect: () => void;
}) {
  return (
    <li>
      <button
        type="button"
        onClick={onSelect}
        className={cn(
          'flex h-8 w-full items-center gap-2 rounded-md px-2 text-start hover:bg-muted/70',
          open && 'bg-muted',
        )}
      >
        <WorkflowRunStatusIcon status={run.status} />
        <span className="min-w-0 flex-1 truncate text-sm font-medium">
          {label} #{run.seq}
        </span>
        <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
          {formatTime(run.createdAt, locale)}
        </span>
      </button>
    </li>
  );
}
