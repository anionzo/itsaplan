'use client';

import { useTranslations } from 'next-intl';
import { ExternalLink } from 'lucide-react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import SectionPageView from '@/components/common/page/SectionPageView';
import { teamSectionPath } from '@/utils/paths';
import { useTeamQuery } from '@/services/teams.service';
import { useSlpConsoleQuery } from './services/slp.service';

export default function SlpConsolePage({ teamId }: { teamId: number }) {
  const t = useTranslations('slp');
  const config = useSlpConsoleQuery(teamId);
  const team = useTeamQuery(teamId).data;

  return (
    <SectionPageView title={t('console')} description={t('consolePageDescription')} wide>
      {config.isPending ? null : !config.data?.consoleOrigin ? (
        <div className="rounded-md border border-dashed p-8 text-center">
          <p className="text-sm text-muted-foreground">{t('consoleNotConfigured')}</p>
          {team && (
            <Button variant="outline" size="sm" className="mt-4" asChild>
              <Link href={teamSectionPath(team.ref, 'slp')}>{t('consoleConfigure')}</Link>
            </Button>
          )}
        </div>
      ) : (
        <div className="space-y-2">
          <div className="flex justify-end">
            <Button variant="outline" size="sm" asChild>
              <a href={config.data.consoleOrigin} target="_blank" rel="noreferrer">
                <ExternalLink className="size-4" />
                {t('consoleOpenExternal')}
              </a>
            </Button>
          </div>
          <iframe
            title={t('console')}
            src={config.data.consoleOrigin}
            className="h-[78vh] w-full rounded-md border bg-background"
          />
        </div>
      )}
    </SectionPageView>
  );
}
