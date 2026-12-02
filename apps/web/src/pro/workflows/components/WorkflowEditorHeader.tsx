import { ArrowLeft, History, Play, Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';

export default function WorkflowEditorHeader({
  name,
  canEdit,
  canRun,
  busy,
  dockOpen,
  onBack,
  onAddStep,
  onRun,
  onOpenDock,
}: {
  name: string;
  canEdit: boolean;
  canRun: boolean;
  busy: boolean;
  dockOpen: boolean;
  onBack: () => void;
  onAddStep: () => void;
  onRun: () => void;
  onOpenDock: () => void;
}) {
  const t = useTranslations('sections.workflows');
  return (
    <div className="flex h-14 shrink-0 items-center gap-2 border-b px-4">
      <Button variant="ghost" size="icon" onClick={onBack} aria-label={t('back')}>
        <ArrowLeft className="size-4 rtl:rotate-180" />
      </Button>
      <div className="min-w-0 flex-1">
        <h1 dir="auto" className="truncate text-sm font-semibold">
          {name}
        </h1>
        <p className="text-xs text-muted-foreground">{t('canvasHint')}</p>
      </div>
      {canEdit && (
        <Button variant="outline" size="sm" disabled={busy} onClick={onAddStep}>
          <Plus className="size-4" />
          {t('addStep')}
        </Button>
      )}
      {canRun && (
        <Button size="sm" disabled={busy} onClick={onRun}>
          <Play className="size-4" />
          {t('run')}
        </Button>
      )}
      {!dockOpen && (
        <Button variant="outline" size="sm" onClick={onOpenDock}>
          <History className="size-4" />
          {t('showRuns')}
        </Button>
      )}
    </div>
  );
}
