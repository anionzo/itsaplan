'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import type { SlpHub } from '@/lib/api/endpoints/slp';
import { usePaging } from '@/hooks/usePaging';
import ListPager from '@/components/common/ListPager';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { useSlpSessionsQuery } from '../services/slp.service';
import SlpSessionFilters, { type SlpFilters } from './SlpSessionFilters';
import SlpSessionsCard from './SlpSessionsCard';
import SlpSessionTree from './SlpSessionTree';
import SlpSessionDetailActions from './SlpSessionDetailActions';

export default function SlpSessionsPanel({
  teamId,
  hubs,
  canEdit,
  projectHint,
}: {
  teamId: number;
  hubs: SlpHub[];
  canEdit: boolean;
  projectHint?: string;
}) {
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

  const hasMatchingHubProject = Boolean(
    projectHint && hubs.some((hub) => hub.projects.includes(projectHint)),
  );
  const filteredByHint = Boolean(projectHint && filters.project === projectHint);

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

  return (
    <>
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle>{t('sessions')}</CardTitle>
              <CardDescription>{t('sessionsDescription')}</CardDescription>
            </div>
            {hasMatchingHubProject && projectHint && (
              <Button
                variant={filteredByHint ? 'secondary' : 'outline'}
                size="sm"
                onClick={() => {
                  setFilters({ ...filters, project: filteredByHint ? '' : projectHint });
                  paging.reset();
                }}
              >
                {t('project')}: <span dir="ltr">{projectHint}</span>
              </Button>
            )}
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <SlpSessionFilters
            hubs={hubs}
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
              hub={hubs.find((hub) => hub.id === selected.hubId)}
              session={selected}
              canEdit={canEdit}
            />
            <SlpSessionTree teamId={teamId} hubId={selected.hubId} agentId={selected.agentId} />
          </CardContent>
        </Card>
      )}
    </>
  );
}
