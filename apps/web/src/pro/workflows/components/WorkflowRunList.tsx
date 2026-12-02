import { useLocale, useTranslations } from 'next-intl';
import type { WorkflowRunSummary } from '@/lib/api/endpoints/proWorkflows';
import WorkflowRunRow from './WorkflowRunRow';

const LABEL = 'px-2 py-1 text-xs font-medium text-muted-foreground';

// The dock's first column: active runs first, then the finished history, newest first.
export default function WorkflowRunList({
  runs,
  selectedRunId,
  onSelectRun,
}: {
  runs: WorkflowRunSummary[];
  selectedRunId: number | null;
  onSelectRun: (runId: number) => void;
}) {
  const t = useTranslations('sections.workflows');
  const locale = useLocale();
  const running = runs.filter((run) => run.status === 'running');
  const history = runs.filter((run) => run.status !== 'running');

  const row = (run: WorkflowRunSummary) => (
    <WorkflowRunRow
      key={run.id}
      run={run}
      open={run.id === selectedRunId}
      locale={locale}
      label={t('runLabel')}
      onSelect={() => onSelectRun(run.id)}
    />
  );

  return (
    <div className="min-h-0 overflow-y-auto bg-muted/30 p-2">
      <p className={LABEL}>{t('runningNow')}</p>
      <ul className="mt-1">
        {running.map(row)}
        {running.length === 0 && (
          <li className="px-2 py-1 text-xs text-muted-foreground">{t('noneRunning')}</li>
        )}
      </ul>
      <p className={`${LABEL} mt-3`}>{t('history')}</p>
      <ul className="mt-1 flex flex-col gap-0.5">
        {history.map(row)}
        {history.length === 0 && (
          <li className="px-2 py-1 text-xs text-muted-foreground">{t('noRuns')}</li>
        )}
      </ul>
    </div>
  );
}
