'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { ExternalLink, RefreshCw } from 'lucide-react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import SectionPageView from '@/components/common/page/SectionPageView';
import { teamSectionPath } from '@/utils/paths';
import { useTeamQuery } from '@/services/teams.service';
import { useCreateSlpConsoleBootstrap, useSlpConsoleQuery } from './services/slp.service';

export default function SlpConsolePage({ teamId }: { teamId: number }) {
  const t = useTranslations('slp');
  const config = useSlpConsoleQuery(teamId);
  const teamQuery = useTeamQuery(teamId);
  const team = teamQuery.data;
  const canEdit = team?.permissions?.slp_registry?.edit ?? false;
  const bootstrap = useCreateSlpConsoleBootstrap(teamId);
  const mutateBootstrap = bootstrap.mutateAsync;

  const [iframeSrc, setIframeSrc] = useState<string | null>(null);
  const [reloadSeq, setReloadSeq] = useState(0);

  const consoleOrigin = config.data?.consoleOrigin ?? null;
  const embedEnabled = config.data?.embedEnabled ?? true;
  const profileCount = config.data?.profileCount ?? 0;
  const shouldBootstrap = canEdit && profileCount > 0;

  useEffect(() => {
    if (config.isPending || !consoleOrigin || !embedEnabled) {
      setIframeSrc(null);
      return;
    }
    if (teamQuery.isPending) return;
    if (!shouldBootstrap) {
      setIframeSrc(consoleOrigin);
      return;
    }

    let cancelled = false;
    setIframeSrc(null);
    mutateBootstrap()
      .then((res) => {
        if (cancelled) return;
        setIframeSrc(`${consoleOrigin}/bootstrap.html#token=${encodeURIComponent(res.token)}`);
      })
      .catch(() => {
        if (!cancelled) setIframeSrc(consoleOrigin);
      });

    return () => {
      cancelled = true;
    };
  }, [
    teamId,
    config.isPending,
    consoleOrigin,
    embedEnabled,
    shouldBootstrap,
    teamQuery.isPending,
    mutateBootstrap,
    reloadSeq,
  ]);

  return (
    <SectionPageView title={t('console')} description={t('consolePageDescription')} wide>
      {config.isPending ? null : !consoleOrigin ? (
        <div className="rounded-md border border-dashed p-8 text-center">
          <p className="text-sm text-muted-foreground">{t('consoleNotConfigured')}</p>
          {team && (
            <Button variant="outline" size="sm" className="mt-4" asChild>
              <Link href={teamSectionPath(team.ref, 'slp')}>{t('consoleConfigure')}</Link>
            </Button>
          )}
        </div>
      ) : !embedEnabled ? (
        <div className="rounded-md border border-dashed p-8 text-center">
          <p className="text-sm text-muted-foreground">{t('consoleEmbedDisabled')}</p>
          <Button variant="outline" size="sm" className="mt-4" asChild>
            <a href={consoleOrigin} target="_blank" rel="noopener noreferrer">
              <ExternalLink className="size-4" />
              {t('consoleOpenExternal')}
            </a>
          </Button>
        </div>
      ) : (
        <div className="space-y-2">
          <div className="flex justify-end gap-2">
            {canEdit && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => setReloadSeq((seq) => seq + 1)}
                disabled={bootstrap.isPending}
              >
                <RefreshCw className="size-4" />
                {t('consoleReload')}
              </Button>
            )}
            <Button variant="outline" size="sm" asChild>
              <a href={consoleOrigin} target="_blank" rel="noopener noreferrer">
                <ExternalLink className="size-4" />
                {t('consoleOpenExternal')}
              </a>
            </Button>
          </div>
          {iframeSrc ? (
            <iframe
              key={`${teamId}:${reloadSeq}`}
              title={t('console')}
              src={iframeSrc}
              className="h-[78vh] w-full rounded-md border bg-background"
            />
          ) : (
            <div className="flex h-[78vh] w-full items-center justify-center rounded-md border bg-background text-sm text-muted-foreground">
              {t('consoleBootstrapping')}
            </div>
          )}
        </div>
      )}
    </SectionPageView>
  );
}
