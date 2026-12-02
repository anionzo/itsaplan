import { PanelBottom, PanelRight, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type {
  WorkflowRunDetail,
  WorkflowRunStep,
  WorkflowRunSummary,
} from '@/lib/api/endpoints/proWorkflows';
import { cn } from '@/lib/utils';
import WorkflowRunDetailView from './WorkflowRunDetail';
import WorkflowRunList from './WorkflowRunList';
import WorkflowRunStepDetail from './WorkflowRunStepDetail';

export type WorkflowDockSide = 'bottom' | 'right';

// The live run history dock. Bottom is the preview's shape; the right variant keeps
// the same three columns inside a full-height panel.
export default function WorkflowRunDock({
  side,
  runs,
  run,
  selectedRunId,
  selectedRunStepId,
  projectRef,
  onSelectRun,
  onSelectRunStep,
  onSideChange,
  onClose,
}: {
  side: WorkflowDockSide;
  runs: WorkflowRunSummary[];
  run: WorkflowRunDetail | undefined;
  selectedRunId: number | null;
  selectedRunStepId: number | null;
  projectRef: string;
  onSelectRun: (runId: number) => void;
  onSelectRunStep: (runStepId: number) => void;
  onSideChange: (side: WorkflowDockSide) => void;
  onClose: () => void;
}) {
  const t = useTranslations('sections.workflows');
  const step: WorkflowRunStep | undefined = run?.steps.find((one) => one.id === selectedRunStepId);

  return (
    <section
      className={cn(
        'flex min-h-0 shrink-0 flex-col bg-card',
        side === 'bottom' ? 'h-[300px] border-t' : 'w-[min(980px,78vw)] border-s',
      )}
      aria-label={t('runs')}
    >
      <div className="flex h-11 shrink-0 items-center gap-2 px-4 text-muted-foreground">
        <p className="me-auto text-sm font-semibold text-foreground">{t('runs')}</p>
        <span className="flex gap-0.5 rounded-md bg-muted p-0.5">
          {(['right', 'bottom'] as const).map((one) => {
            const Icon = one === 'right' ? PanelRight : PanelBottom;
            return (
              <button
                key={one}
                type="button"
                onClick={() => onSideChange(one)}
                aria-label={t(one === 'right' ? 'dockRight' : 'dockBottom')}
                className={cn(
                  'grid h-[22px] w-6 place-items-center rounded-[4px]',
                  side === one && 'bg-card text-foreground',
                )}
              >
                <Icon className="size-3.5" />
              </button>
            );
          })}
        </span>
        <button type="button" onClick={onClose} aria-label={t('close')}>
          <X className="mx-[5px] size-3.5" />
        </button>
      </div>
      <div className="grid min-h-0 flex-1 md:grid-cols-[minmax(220px,352fr)_minmax(320px,416fr)] xl:grid-cols-[minmax(220px,352fr)_minmax(320px,416fr)_minmax(420px,672fr)]">
        <WorkflowRunList runs={runs} selectedRunId={selectedRunId} onSelectRun={onSelectRun} />
        <WorkflowRunDetailView
          run={run}
          selectedRunStepId={selectedRunStepId}
          onSelectStep={onSelectRunStep}
        />
        <WorkflowRunStepDetail
          run={run}
          step={step}
          projectRef={projectRef}
          onSelectRunStep={onSelectRunStep}
        />
      </div>
    </section>
  );
}
