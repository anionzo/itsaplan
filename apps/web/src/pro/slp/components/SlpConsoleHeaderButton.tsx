'use client';

import Link from 'next/link';
import { TerminalSquare } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { consolePath } from '@/utils/paths';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useSlpConsolesQuery } from '../services/slp.service';

export default function SlpConsoleHeaderButton({ teamRef }: { teamRef?: string }) {
  const t = useTranslations('slp');
  const consoles = useSlpConsolesQuery();
  const configured = (consoles.data ?? []).filter((entry) => Boolean(entry.consoleOrigin));
  if (configured.length === 0) return null;

  const preferred = teamRef && configured.some((entry) => entry.teamRef === teamRef);
  const href = consolePath(preferred ? teamRef : undefined);

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="outline" size="icon" className="size-8 shrink-0" asChild>
          <Link href={href} aria-label={t('console')}>
            <TerminalSquare />
          </Link>
        </Button>
      </TooltipTrigger>
      <TooltipContent>{t('console')}</TooltipContent>
    </Tooltip>
  );
}
