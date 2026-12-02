import { Copy } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import type { WorkflowRunDetail, WorkflowRunStep } from '@/lib/api/endpoints/proWorkflows';
import WorkflowRunStepHeader from './WorkflowRunStepHeader';

const LABEL = 'text-xs font-medium text-muted-foreground';
const BOX = 'flex min-h-0 flex-col gap-4 rounded-lg bg-muted/50 px-3.5 py-3';

// The dock's third column: one execution row of one step, with its earlier/later
// rounds as the segmented selector. Send-back notes are shown verbatim with the input.
export default function WorkflowRunStepDetail({
  run,
  step,
  projectRef,
  onSelectRunStep,
}: {
  run: WorkflowRunDetail | undefined;
  step: WorkflowRunStep | undefined;
  projectRef: string;
  onSelectRunStep: (runStepId: number) => void;
}) {
  const t = useTranslations('sections.workflows');
  if (!run || !step) {
    return (
      <div className="hidden min-w-0 items-center justify-center text-sm text-muted-foreground xl:flex">
        {t('selectStep')}
      </div>
    );
  }
  const rounds = run.steps.filter((one) => one.stepId === step.stepId);
  const copyOutput = () => {
    void navigator.clipboard.writeText(step.output ?? '').then(() => toast.success(t('copied')));
  };

  return (
    <div className="hidden min-h-0 min-w-0 flex-col overflow-hidden xl:flex">
      <WorkflowRunStepHeader
        step={step}
        rounds={rounds}
        projectRef={projectRef}
        onSelectRunStep={onSelectRunStep}
      />
      <div className="grid min-h-0 flex-1 grid-cols-2 overflow-hidden">
        <section className="flex min-h-0 min-w-0 flex-col gap-2 overflow-hidden px-4 py-3">
          <p className={LABEL}>{t('got')}</p>
          <div className={`${BOX} overflow-y-auto`}>
            <div className="space-y-2">
              <p className="text-xs font-medium">{t('task')}</p>
              <pre dir="auto" className="font-sans text-sm whitespace-pre-wrap">
                {step.input || t('emptyText')}
              </pre>
            </div>
            {step.sendbackNotes && (
              <div className="space-y-2 border-t pt-3">
                <p className="text-xs font-medium">{t('notes')}</p>
                <pre dir="auto" className="font-sans text-sm whitespace-pre-wrap">
                  {step.sendbackNotes}
                </pre>
              </div>
            )}
          </div>
        </section>
        <section className="flex min-h-0 min-w-0 flex-col gap-2 overflow-hidden px-4 py-3">
          <p className={`${LABEL} flex items-center justify-between`}>
            {t('returned')}
            <button type="button" onClick={copyOutput} aria-label={t('copy')}>
              <Copy className="size-[13px]" />
            </button>
          </p>
          <div className={`${BOX} overflow-y-auto`}>
            <pre dir="auto" className="font-sans text-sm whitespace-pre-wrap">
              {step.output || t('emptyText')}
            </pre>
          </div>
        </section>
      </div>
    </div>
  );
}
