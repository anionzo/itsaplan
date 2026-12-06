'use client';

import Link from 'next/link';
import { Settings } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useShell } from '@/context/shellContext';
import { useLiveRefresh } from '@/hooks/useLiveRefresh';
import { usePermissions } from '@/hooks/usePermissions';
import { useTeamQuery } from '@/services/teams.service';
import { qk } from '@/services/queryKeys';
import { teamSectionPath } from '@/utils/paths';
import { revScope } from '@/utils/revScopes';
import SectionPageView from '@/components/common/page/SectionPageView';
import { Button } from '@/components/ui/button';
import { useSlpHubsQuery } from '../services/slp.service';
import SlpHubsCard from './SlpHubsCard';
import SlpSessionsPanel from './SlpSessionsPanel';

export default function SlpOperationalContent({ teamId }: { teamId: number }) {
  const { project } = useShell();
  const t = useTranslations('slp');
  const tCommon = useTranslations('common');
  const { can } = usePermissions();
  const team = useTeamQuery(teamId).data;
  const hubs = useSlpHubsQuery(teamId);
  useLiveRefresh({ scope: revScope.slpRegistry(teamId), targets: [qk.slpRegistry(teamId)] });

  const canEdit = can('slp_registry', 'edit') || (team?.permissions?.slp_registry?.edit ?? false);
  const settingsHref = team ? teamSectionPath(team.ref, 'slp') : null;
  const projectHint = project?.project.key.toLowerCase();

  return (
    <SectionPageView
      title={t('title')}
      description={t('operationalDescription')}
      wide
      actions={
        settingsHref ? (
          <Button variant="outline" size="sm" asChild>
            <Link href={settingsHref}>
              <Settings className="size-4" />
              {t('configureSettings')}
            </Link>
          </Button>
        ) : undefined
      }
    >
      <div className="space-y-4">
        {hubs.isPending ? (
          <p className="text-sm text-muted-foreground">{tCommon('loading')}</p>
        ) : hubs.isError ? (
          <p className="text-sm text-destructive">{t('hubsFailed')}</p>
        ) : (
          <SlpHubsCard hubs={hubs.data ?? []} canEdit={false} onEdit={() => undefined} />
        )}
        <SlpSessionsPanel
          teamId={teamId}
          hubs={hubs.data ?? []}
          canEdit={canEdit}
          projectHint={projectHint}
        />
      </div>
    </SectionPageView>
  );
}
