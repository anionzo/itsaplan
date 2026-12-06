'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { ArrowLeft, ExternalLink, RotateCcw, Settings } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import InterfaceMenu from '@/components/layout/InterfaceMenu';
import UserMenu from '@/components/layout/UserMenu';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Separator } from '@/components/ui/separator';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { consolePath, teamSectionPath } from '@/utils/paths';
import SlpConsolePage from './SlpConsolePage';
import { useSlpConsolesQuery } from './services/slp.service';

export default function GlobalSlpConsolePage() {
  const t = useTranslations('slp');
  const tCommon = useTranslations('common');
  const router = useRouter();
  const searchParams = useSearchParams();
  const consoles = useSlpConsolesQuery();
  const [resetSeq, setResetSeq] = useState(0);

  useDocumentTitle(t('console'));

  const entries = consoles.data ?? [];
  const requestedTeam = searchParams.get('team');
  const active =
    (requestedTeam ? entries.find((entry) => entry.teamRef === requestedTeam) : undefined) ??
    entries.find((entry) => Boolean(entry.consoleOrigin)) ??
    entries[0] ??
    null;

  return (
    <div className="flex h-svh flex-col bg-background">
      <header className="flex h-12 shrink-0 items-center gap-2 border-b px-2 sm:px-4">
        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="ghost" size="icon" className="size-8 shrink-0" asChild>
              <Link href="/" aria-label={tCommon('back')}>
                <ArrowLeft />
              </Link>
            </Button>
          </TooltipTrigger>
          <TooltipContent>{tCommon('back')}</TooltipContent>
        </Tooltip>

        <Separator orientation="vertical" className="me-1 h-4" />
        <span className="truncate text-sm font-medium">{t('console')}</span>

        {entries.length > 1 && active && (
          <Select
            value={active.teamRef}
            onValueChange={(value) => router.replace(consolePath(value))}
          >
            <SelectTrigger size="sm" className="ms-2 max-w-52" aria-label={t('consoleTeamSelect')}>
              <SelectValue placeholder={t('consoleTeamSelect')} />
            </SelectTrigger>
            <SelectContent>
              {entries.map((entry) => (
                <SelectItem key={entry.teamId} value={entry.teamRef}>
                  {entry.teamName}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}

        <div className="ms-auto flex items-center gap-2">
          {active?.consoleOrigin && active.embedEnabled && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="outline"
                  size="icon"
                  className="size-8 shrink-0"
                  aria-label={t('consoleResetBrowser')}
                  onClick={() => {
                    setResetSeq((seq) => seq + 1);
                    toast.success(t('consoleBrowserResetDone'));
                  }}
                >
                  <RotateCcw />
                </Button>
              </TooltipTrigger>
              <TooltipContent>{t('consoleResetBrowser')}</TooltipContent>
            </Tooltip>
          )}

          {active?.consoleOrigin && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button variant="outline" size="icon" className="size-8 shrink-0" asChild>
                  <a
                    href={active.consoleOrigin}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={t('consoleOpenExternal')}
                  >
                    <ExternalLink />
                  </a>
                </Button>
              </TooltipTrigger>
              <TooltipContent>{t('consoleOpenExternal')}</TooltipContent>
            </Tooltip>
          )}

          {active && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button variant="outline" size="icon" className="size-8 shrink-0" asChild>
                  <Link
                    href={teamSectionPath(active.teamRef, 'slp')}
                    aria-label={t('configureSettings')}
                  >
                    <Settings />
                  </Link>
                </Button>
              </TooltipTrigger>
              <TooltipContent>{t('configureSettings')}</TooltipContent>
            </Tooltip>
          )}

          <InterfaceMenu />
          <UserMenu />
        </div>
      </header>

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {consoles.isPending ? null : !active ? (
          <div className="flex flex-1 items-center justify-center px-4 text-center text-sm text-muted-foreground">
            {t('consoleNoAccess')}
          </div>
        ) : (
          <SlpConsolePage key={active.teamId} teamId={active.teamId} resetSeq={resetSeq} />
        )}
      </div>
    </div>
  );
}
