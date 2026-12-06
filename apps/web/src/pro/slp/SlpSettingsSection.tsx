'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import type { SlpHub } from '@/lib/api/endpoints/slp';
import { useTeamQuery } from '@/services/teams.service';
import { useLiveRefresh } from '@/hooks/useLiveRefresh';
import { revScope } from '@/utils/revScopes';
import { qk } from '@/services/queryKeys';
import SectionPageView from '@/components/common/page/SectionPageView';
import { useSlpHubsQuery } from './services/slp.service';
import SlpHubsCard from './components/SlpHubsCard';
import SlpHubEditDialog from './components/SlpHubEditDialog';
import SlpConsoleCard from './components/SlpConsoleCard';
import SlpConsoleProfilesCard from './components/SlpConsoleProfilesCard';

export default function SlpSettingsSection({ teamId }: { teamId: number }) {
  const t = useTranslations('slp');
  const tCommon = useTranslations('common');
  const [editingHub, setEditingHub] = useState<SlpHub | null>(null);
  const hubs = useSlpHubsQuery(teamId);
  const permissions = useTeamQuery(teamId).data?.permissions;
  const canEdit = permissions?.slp_registry?.edit ?? false;
  useLiveRefresh({ scope: revScope.slpRegistry(teamId), targets: [qk.slpRegistry(teamId)] });

  return (
    <SectionPageView title={t('title')} description={t('description')} wide>
      <div className="space-y-4">
        <SlpConsoleCard teamId={teamId} canEdit={canEdit} />
        <SlpConsoleProfilesCard teamId={teamId} canEdit={canEdit} />
        {hubs.isPending ? (
          <p className="text-sm text-muted-foreground">{tCommon('loading')}</p>
        ) : hubs.isError ? (
          <p className="text-sm text-destructive">{t('hubsFailed')}</p>
        ) : (
          <SlpHubsCard hubs={hubs.data ?? []} canEdit={canEdit} onEdit={setEditingHub} />
        )}
        {editingHub && (
          <SlpHubEditDialog teamId={teamId} hub={editingHub} onClose={() => setEditingHub(null)} />
        )}
      </div>
    </SectionPageView>
  );
}
