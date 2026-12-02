import { CircleDot } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import type { WorkflowRunDetail as WorkflowRunDetailDto } from '@/lib/api/endpoints/proWorkflows';
import WorkflowRunStatusIcon from './WorkflowRunStatusIcon';
import WorkflowRunStepRow from './WorkflowRunStepRow';
import { formatCost, formatTime, formatTokens } from '../utils/workflowFormat';

const FIGURES = ['tokens', 'cost', 'took'] as const;

// The dock's middle column: trigger, spend so far and every execution row of the
// selected run. Repeated rounds of one step are separate rows.
export default function WorkflowRunDetail({
  run,
  selectedRunStepId,
  onSelectStep,
}: {
  run: WorkflowRunDetailDto | undefined;
  selectedRunStepId: number | null;
  onSelectStep: (runStepId: number) => void;
}) {
  const t = useTranslations('sections.workflows');
  const locale = useLocale();
  if (!run) {
    return (
      <div className="hidden items-center justify-center px-4 text-sm text-muted-foreground md:flex">
        {t('selectRun')}
      </div>
    );
  }

  const cost = run.steps.reduce((sum, step) => sum + (step.cost ?? 0), 0);
  const tokens = run.steps.reduce(
    (sum, step) => sum + (step.inputTokens ?? 0) + (step.outputTokens ?? 0),
    0,
  );
  const agentRuns = run.steps.filter((step) => step.agentRunId != null).length;
  const triggerKinds = {
    manual: t('triggerKind.manual'),
    cron: t('triggerKind.cron'),
    issue_event: t('triggerKind.issue_event'),
    webhook: t('triggerKind.webhook'),
  };
  const triggerKind =
    run.trigger in triggerKinds
      ? triggerKinds[run.trigger as keyof typeof triggerKinds]
      : run.trigger;
  const facts = [
    [t('costSoFar'), formatCost(cost)],
    [t('tokensSoFar'), formatTokens(tokens)],
    [t('agentRuns'), String(agentRuns)],
  ];

  return (
    <div className="hidden min-h-0 flex-col gap-4 overflow-y-auto px-4 pt-3 pb-4 md:flex">
      <div className="flex items-center gap-3">
        <span className="grid size-9 shrink-0 place-items-center rounded-full bg-muted">
          <WorkflowRunStatusIcon status={run.status} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">
            {t('runLabel')} #{run.seq} · {t(`status.${run.status}`)}
          </p>
          <p className="mt-1 truncate text-xs text-muted-foreground">
            {formatTime(run.createdAt, locale)}
            {run.finishedAt && ` — ${formatTime(run.finishedAt, locale)}`}
          </p>
        </div>
      </div>
      <div className="flex items-center gap-2 rounded-lg bg-muted/50 py-1.5 ps-2 pe-2.5">
        <span className="grid size-7 shrink-0 place-items-center rounded-md bg-muted text-muted-foreground">
          <CircleDot className="size-3.5" />
        </span>
        <span className="text-xs font-medium text-muted-foreground">{t('trigger')}</span>
        <span className="truncate text-sm">{triggerKind}</span>
      </div>
      {run.failReason && (
        <p className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {run.failReason}
        </p>
      )}
      <dl className="grid grid-cols-3 gap-4 rounded-lg bg-muted/50 px-4 py-3">
        {facts.map(([label, value]) => (
          <div key={label} className="min-w-0">
            <dt className="truncate text-xs text-muted-foreground">{label}</dt>
            <dd className="mt-1 truncate text-sm font-semibold tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      <div className="flex flex-col gap-1.5">
        <p className="flex items-baseline gap-2 text-xs text-muted-foreground">
          <span className="me-auto font-medium">{t('steps')}</span>
          {FIGURES.map((figure) => (
            <span key={figure} className="w-12 truncate text-end">
              {t(figure)}
            </span>
          ))}
        </p>
        <ul className="-mx-2 flex flex-col gap-0.5">
          {run.steps.map((step) => (
            <WorkflowRunStepRow
              key={step.id}
              step={step}
              open={step.id === selectedRunStepId}
              unknownStep={t('unknownStep')}
              onSelect={() => onSelectStep(step.id)}
            />
          ))}
        </ul>
      </div>
    </div>
  );
}
