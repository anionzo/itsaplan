import { ArrowLeft, ArrowRight, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';

export default function WorkflowStepActions({
  first,
  last,
  only,
  busy,
  saveDisabled,
  onMoveEarlier,
  onMoveLater,
  onDelete,
  onSave,
}: {
  first: boolean;
  last: boolean;
  only: boolean;
  busy: boolean;
  saveDisabled: boolean;
  onMoveEarlier: () => void;
  onMoveLater: () => void;
  onDelete: () => void;
  onSave: () => void;
}) {
  const t = useTranslations('sections.workflows');
  return (
    <div className="mt-4 flex items-center gap-1 border-t pt-3">
      <Button
        variant="outline"
        size="icon"
        disabled={first || busy}
        onClick={onMoveEarlier}
        aria-label={t('moveEarlier')}
      >
        <ArrowLeft className="size-4 rtl:rotate-180" />
      </Button>
      <Button
        variant="outline"
        size="icon"
        disabled={last || busy}
        onClick={onMoveLater}
        aria-label={t('moveLater')}
      >
        <ArrowRight className="size-4 rtl:rotate-180" />
      </Button>
      <Button
        variant="outline"
        size="icon"
        disabled={only || busy}
        onClick={onDelete}
        aria-label={t('removeStep')}
      >
        <Trash2 className="size-4" />
      </Button>
      <Button className="ms-auto" size="sm" disabled={saveDisabled || busy} onClick={onSave}>
        {t('saveStep')}
      </Button>
    </div>
  );
}
