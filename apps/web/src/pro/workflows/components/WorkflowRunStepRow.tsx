import { useTranslations } from 'next-intl';
import type { WorkflowRunStep } from '@/lib/api/endpoints/proWorkflows';
import { cn } from '@/lib/utils';
import WorkflowStatusIcon from './WorkflowStatusIcon';
import { formatCost, formatDuration, formatTokens } from '../utils/workflowFormat';

export default function WorkflowRunStepRow({
  step,
  open,
  unknownStep,
  onSelect,
}: {
  step: WorkflowRunStep;
  open: boolean;
  unknownStep: string;
  onSelect: () => void;
}) {
  const t = useTranslations('sections.workflows');
  const tokens =
    step.inputTokens == null && step.outputTokens == null
      ? null
      : (step.inputTokens ?? 0) + (step.outputTokens ?? 0);
  return (
    <li>
      <button
        type="button"
        onClick={onSelect}
        className={cn(
          'flex min-h-[30px] w-full items-center gap-2 rounded-md px-2 py-1 text-start hover:bg-muted/70',
          open && 'bg-muted',
        )}
      >
        <WorkflowStatusIcon state={step.state} />
        <span className="min-w-0 flex-1 truncate text-sm">
          {step.stepName ?? unknownStep}
          {step.round > 1 && (
            <span className="ms-1 text-xs text-muted-foreground">
              {t('roundShort', { round: step.round })}
            </span>
          )}
        </span>
        <span className="w-12 text-end text-xs text-muted-foreground tabular-nums">
          {step.state !== 'running' && formatTokens(tokens)}
        </span>
        <span className="w-12 text-end text-xs text-muted-foreground tabular-nums">
          {step.state !== 'running' && formatCost(step.cost)}
        </span>
        <span className="w-12 text-end text-xs text-muted-foreground tabular-nums">
          {step.state !== 'running' && formatDuration(step.tookMs)}
        </span>
      </button>
    </li>
  );
}
