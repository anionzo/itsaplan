import { Check, CircleSlash, LoaderCircle, X } from 'lucide-react';
import type { WorkflowRunStatus } from '@/lib/api/endpoints/proWorkflows';
import { cn } from '@/lib/utils';

const ICONS = {
  done: { Icon: Check, className: 'text-green-500' },
  running: { Icon: LoaderCircle, className: 'animate-spin text-foreground' },
  failed: { Icon: X, className: 'text-destructive' },
  canceled: { Icon: CircleSlash, className: 'text-muted-foreground' },
};

export default function WorkflowRunStatusIcon({ status }: { status: WorkflowRunStatus }) {
  const { Icon, className } = ICONS[status];
  return <Icon strokeWidth={2.5} className={cn('size-3.5 shrink-0', className)} />;
}
