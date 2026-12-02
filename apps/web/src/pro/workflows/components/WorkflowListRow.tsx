import { ChevronRight, Trash2, Workflow } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import type { AgentWorkflow } from '@/lib/api/endpoints/proWorkflows';
import { Button } from '@/components/ui/button';
import { formatTime } from '../utils/workflowFormat';

export default function WorkflowListRow({
  workflow,
  canDelete,
  onOpen,
  onDelete,
}: {
  workflow: AgentWorkflow;
  canDelete: boolean;
  onOpen: () => void;
  onDelete: () => void;
}) {
  const t = useTranslations('sections.workflows');
  const locale = useLocale();
  return (
    <li className="flex items-center gap-3 px-4 py-3">
      <button
        type="button"
        onClick={onOpen}
        className="flex min-w-0 flex-1 items-center gap-3 text-start"
      >
        <span className="grid size-9 shrink-0 place-items-center rounded-md bg-muted text-muted-foreground">
          <Workflow className="size-4" />
        </span>
        <span className="min-w-0 flex-1">
          <span dir="auto" className="block truncate text-sm font-medium">
            {workflow.name}
          </span>
          <span className="mt-0.5 block text-xs text-muted-foreground">
            {t('stepsCount', { count: workflow.steps.length })} ·{' '}
            {formatTime(workflow.updatedAt, locale)}
          </span>
        </span>
        <ChevronRight className="size-4 shrink-0 text-muted-foreground rtl:rotate-180" />
      </button>
      {canDelete && (
        <Button variant="ghost" size="icon" aria-label={t('delete')} onClick={onDelete}>
          <Trash2 className="size-4" />
        </Button>
      )}
    </li>
  );
}
