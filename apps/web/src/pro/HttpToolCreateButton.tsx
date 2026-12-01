'use client';

import { useTranslations } from 'next-intl';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';

// Opens the HTTP tool editor on a new tool. type=button: the agent editor renders it
// inside its own form, which it must not submit.
export default function HttpToolCreateButton({ onCreate }: { onCreate: () => void }) {
  const t = useTranslations('teams.tools');
  return (
    <Button type="button" variant="outline" size="sm" onClick={onCreate}>
      <Plus className="size-4" />
      {t('ownTool')}
    </Button>
  );
}
