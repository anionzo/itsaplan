'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { ExternalLink } from 'lucide-react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import SectionPageView from '@/components/common/page/SectionPageView';
import { teamSectionPath } from '@/utils/paths';
import { useTeamQuery } from '@/services/teams.service';
import {
  consumeSlpConsoleSyncNeeded,
  useCreateSlpConsoleBootstrap,
  useSlpConsoleQuery,
} from './services/slp.service';

export default function SlpConsolePage({
  teamId,
  resetSeq = 0,
}: {
  teamId: number;
  resetSeq?: number;
}) {
  const t = useTranslations('slp');
  const config = useSlpConsoleQuery(teamId);
  const teamQuery = useTeamQuery(teamId);
  const team = teamQuery.data;
  const canEdit = team?.permissions?.slp_registry?.edit ?? false;
  const bootstrap = useCreateSlpConsoleBootstrap(teamId);
  const mutateBootstrap = bootstrap.mutateAsync;

  const [iframeSrc, setIframeSrc] = useState<string | null>(null);

  const consoleOrigin = config.data?.consoleOrigin ?? null;
  const embedEnabled = config.data?.embedEnabled ?? true;
  const profileCount = config.data?.profileCount ?? 0;
  const isReset = resetSeq > 0;

  useEffect(() => {
    if (config.isPending || !consoleOrigin || !embedEnabled) {
      setIframeSrc(null);
      return;
    }
    if (teamQuery.isPending) return;

    const needsSync = canEdit && consumeSlpConsoleSyncNeeded(teamId);
    const wantsBootstrap = canEdit && (profileCount > 0 || needsSync);
    const resetPrefix = isReset ? 'reset=1&' : '';
    const resetOnlyUrl = `${consoleOrigin}/bootstrap.html#reset=1`;

    if (!wantsBootstrap) {
      setIframeSrc(isReset ? resetOnlyUrl : consoleOrigin);
      return;
    }

    let cancelled = false;
    setIframeSrc(null);
    mutateBootstrap()
      .then((res) => {
        if (cancelled) return;
        setIframeSrc(
          `${consoleOrigin}/bootstrap.html#${resetPrefix}token=${encodeURIComponent(res.token)}`,
        );
      })
      .catch(() => {
        if (!cancelled) setIframeSrc(isReset ? resetOnlyUrl : consoleOrigin);
      });

    return () => {
      cancelled = true;
    };
  }, [
    teamId,
    config.isPending,
    consoleOrigin,
    embedEnabled,
    canEdit,
    profileCount,
    isReset,
    resetSeq,
    teamQuery.isPending,
    mutateBootstrap,
  ]);

  if (config.isPending) return null;

  if (!consoleOrigin) {
    return (
      <SectionPageView title={t('console')} description={t('consolePageDescription')} wide>
        <div className="rounded-md border border-dashed p-8 text-center">
          <p className="text-sm text-muted-foreground">{t('consoleNotConfigured')}</p>
          {team && (
            <Button variant="outline" size="sm" className="mt-4" asChild>
              <Link href={teamSectionPath(team.ref, 'slp')}>{t('consoleConfigure')}</Link>
            </Button>
          )}
        </div>
      </SectionPageView>
    );
  }

  if (!embedEnabled) {
    return (
      <SectionPageView title={t('console')} description={t('consolePageDescription')} wide>
        <div className="rounded-md border border-dashed p-8 text-center">
          <p className="text-sm text-muted-foreground">{t('consoleEmbedDisabled')}</p>
          <Button variant="outline" size="sm" className="mt-4" asChild>
            <a href={consoleOrigin} target="_blank" rel="noopener noreferrer">
              <ExternalLink className="size-4" />
              {t('consoleOpenExternal')}
            </a>
          </Button>
        </div>
      </SectionPageView>
    );
  }

  return iframeSrc ? (
    <iframe
      key={`${teamId}:${resetSeq}`}
      title={t('console')}
      src={iframeSrc}
      className="block min-h-0 w-full flex-1 border-0 bg-background"
    />
  ) : (
    <div className="flex min-h-0 w-full flex-1 items-center justify-center bg-background text-sm text-muted-foreground">
      {t('consoleBootstrapping')}
    </div>
  );
}
