import { Bot, ExternalLink } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import type { WorkflowRunStep } from '@/lib/api/endpoints/proWorkflows';
import { cn } from '@/lib/utils';
import { runnerQueuePath } from '@/utils/paths';
import WorkflowStatusIcon from './WorkflowStatusIcon';
import { formatDuration } from '../utils/workflowFormat';

export default function WorkflowRunStepHeader({
  step,
  rounds,
  projectRef,
  onSelectRunStep,
}: {
  step: WorkflowRunStep;
  rounds: WorkflowRunStep[];
  projectRef: string;
  onSelectRunStep: (runStepId: number) => void;
}) {
  const t = useTranslations('sections.workflows');
  return (
    <div className="flex h-12 shrink-0 items-center gap-3.5 bg-muted/30 px-4 text-[13px] whitespace-nowrap">
      <span className="grid size-6 shrink-0 place-items-center rounded-full bg-muted text-muted-foreground">
        <Bot className="size-3.5" />
      </span>
      <span dir="auto" className="max-w-40 truncate font-medium">
        {step.stepName ?? t('unknownStep')}
      </span>
      <span className="flex shrink-0 items-center gap-1.5 font-medium">
        <WorkflowStatusIcon state={step.state} />
        {t(`stepState.${step.state}`)}
      </span>
      <span className="flex shrink-0 items-center gap-2 text-muted-foreground">
        {t('round')}
        <span className="flex rounded-md bg-muted p-0.5 text-xs tabular-nums">
          {rounds.map((round) => (
            <button
              key={round.id}
              type="button"
              onClick={() => onSelectRunStep(round.id)}
              className={cn(
                'grid h-5 w-6 place-items-center rounded-[4px]',
                round.id === step.id && 'bg-card text-foreground',
              )}
            >
              {round.round}
            </button>
          ))}
        </span>
      </span>
      <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
        {formatDuration(step.tookMs)}
      </span>
      {step.agentRunId != null && (
        <Link
          href={`${runnerQueuePath(projectRef)}/${step.agentRunId}`}
          className="ms-auto flex shrink-0 items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
        >
          {t('fullLog')}
          <ExternalLink className="size-3" />
        </Link>
      )}
    </div>
  );
}
