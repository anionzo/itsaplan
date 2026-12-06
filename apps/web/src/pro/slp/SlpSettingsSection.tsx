'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import type { SlpHub } from '@/lib/api/endpoints/slp';
import { usePaging } from '@/hooks/usePaging';
import { useTeamQuery } from '@/services/teams.service';
import { useLiveRefresh } from '@/hooks/useLiveRefresh';
import { revScope } from '@/utils/revScopes';
import { qk } from '@/services/queryKeys';
import ListPager from '@/components/common/ListPager';
import SectionPageView from '@/components/common/page/SectionPageView';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { useSlpHubsQuery, useSlpSessionsQuery } from './services/slp.service';
import SlpHubsCard from './components/SlpHubsCard';
import SlpSessionFilters, { type SlpFilters } from './components/SlpSessionFilters';
import SlpSessionsCard from './components/SlpSessionsCard';
import SlpSessionTree from './components/SlpSessionTree';
import SlpHubEditDialog from './components/SlpHubEditDialog';
import SlpConsoleCard from './components/SlpConsoleCard';
import SlpSessionDetailActions from './components/SlpSessionDetailActions';

export default function SlpSettingsSection({ teamId }: { teamId: number }) {
  const t = useTranslations('slp');
  const tCommon = useTranslations('common');
  const paging = usePaging(25);
  const [filters, setFilters] = useState<SlpFilters>({
    hubId: '',
    project: '',
    role: '',
    state: '',
    q: '',
  });
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [editingHub, setEditingHub] = useState<SlpHub | null>(null);
  const hubs = useSlpHubsQuery(teamId);
  const permissions = useTeamQuery(teamId).data?.permissions;
  const canEdit = permissions?.slp_registry?.edit ?? false;
  const params = {
    ...paging.params,
    hubId: filters.hubId || undefined,
    project: filters.project.trim() || undefined,
    role: filters.role.trim() || undefined,
    state: filters.state || undefined,
    q: filters.q.trim() || undefined,
  };
  const sessions = useSlpSessionsQuery(teamId, params);
  const selected =
    sessions.data?.items.find((session) => `${session.hubId}:${session.agentId}` === selectedKey) ??
    null;
  useLiveRefresh({ scope: revScope.slpRegistry(teamId), targets: [qk.slpRegistry(teamId)] });

  return (
    <SectionPageView title={t('title')} description={t('description')} wide>
      <div className="space-y-4">
        {hubs.isPending ? (
          <p className="text-sm text-muted-foreground">{tCommon('loading')}</p>
        ) : hubs.isError ? (
          <p className="text-sm text-destructive">{t('hubsFailed')}</p>
        ) : (
          <SlpHubsCard hubs={hubs.data ?? []} canEdit={canEdit} onEdit={setEditingHub} />
        )}
        <SlpConsoleCard teamId={teamId} canEdit={canEdit} />
        <Card>
          <CardHeader>
            <CardTitle>{t('sessions')}</CardTitle>
            <CardDescription>{t('sessionsDescription')}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <SlpSessionFilters
              hubs={hubs.data ?? []}
              filters={filters}
              onChange={(next) => {
                setFilters(next);
                paging.reset();
              }}
            />
            {sessions.isPending ? (
              <p className="text-sm text-muted-foreground">{tCommon('loading')}</p>
            ) : sessions.isError ? (
              <p className="text-sm text-destructive">{t('sessionsFailed')}</p>
            ) : (
              <SlpSessionsCard
                sessions={sessions.data?.items ?? []}
                selected={selectedKey}
                onSelect={(session) => setSelectedKey(`${session.hubId}:${session.agentId}`)}
              />
            )}
            <ListPager paging={paging} total={sessions.data?.total ?? 0} />
          </CardContent>
        </Card>
        {selected && (
          <Card>
            <CardHeader>
              <CardTitle>{t('treeTitle', { name: selected.name ?? selected.agentId })}</CardTitle>
              <CardDescription dir="ltr">{selected.agentId}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <SlpSessionDetailActions
                teamId={teamId}
                hub={hubs.data?.find((hub) => hub.id === selected.hubId)}
                session={selected}
                canEdit={canEdit}
              />
              <SlpSessionTree teamId={teamId} hubId={selected.hubId} agentId={selected.agentId} />
            </CardContent>
          </Card>
        )}
        {editingHub && (
          <SlpHubEditDialog teamId={teamId} hub={editingHub} onClose={() => setEditingHub(null)} />
        )}
      </div>
    </SectionPageView>
  );
}
