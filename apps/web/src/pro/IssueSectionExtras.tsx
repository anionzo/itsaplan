'use client';

import { useTranslations } from 'next-intl';
import { ExternalLink } from 'lucide-react';
import type { IssueWithWatchers } from '@/lib/api/endpoints/issues';
import type { ProjectDetail } from '@/lib/api/endpoints/projects';
import { usePersistedOpen } from '@/hooks/usePersistedOpen';
import { useLiveRefresh } from '@/hooks/useLiveRefresh';
import { useRelativeTime } from '@/context/relativeTimeContext';
import { useTeamQuery } from '@/services/teams.service';
import { revScope } from '@/utils/revScopes';
import { qk } from '@/services/queryKeys';
import IssueSection from '@/features/issue/components/detail/IssueSection';
import IssueSectionHeading from '@/features/issue/components/detail/IssueSectionHeading';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useSlpHubsQuery, useSlpSessionsQuery } from './slp/services/slp.service';
import { slpStateKey } from './slp/utils/slpState';
import { paseoAgentUrl } from './slp/utils/paseoLinks';

export default function IssueSectionExtras({
  project,
  issue,
}: {
  project: ProjectDetail;
  issue: IssueWithWatchers;
}) {
  const t = useTranslations('slp');
  const relativeTime = useRelativeTime();
  const teamId = project.project.teamId;
  const canRead = useTeamQuery(teamId).data?.permissions?.slp_registry?.read ?? false;
  const params = { page: 1, pageSize: 100, issueId: issue.id };
  const sessions = useSlpSessionsQuery(teamId, params, canRead);
  const hubs = useSlpHubsQuery(teamId, canRead);
  const { open, toggle } = usePersistedOpen('issue-slp-open');
  useLiveRefresh({
    scope: canRead ? revScope.slpRegistry(teamId) : null,
    targets: [qk.slpRegistry(teamId)],
    enabled: canRead,
  });

  if (!canRead) return null;
  const rows = sessions.data?.items ?? [];
  if (rows.length === 0 && !sessions.isError) return null;

  return (
    <IssueSection collapsed={!open}>
      <IssueSectionHeading
        label={t('issuePanelTitle')}
        tally={rows.length > 0 ? String(rows.length) : undefined}
        open={open}
        onToggle={toggle}
      />
      {open && (
        <div className="space-y-1.5">
          {sessions.isError ? (
            <p className="text-sm text-destructive">{t('treeFailed')}</p>
          ) : (
            rows.map((session) => {
              const hub = hubs.data?.find((row) => row.id === session.hubId);
              const url = hub ? paseoAgentUrl(hub, session.agentId) : null;
              return (
                <div
                  key={`${session.hubId}:${session.agentId}`}
                  className="flex items-center gap-2 rounded-md border px-2 py-1.5 text-sm"
                >
                  <Badge variant="secondary">{t(slpStateKey(session.state))}</Badge>
                  <span className="min-w-0 flex-1 truncate font-medium">
                    {session.name ?? session.agentId}
                  </span>
                  <span className="text-xs text-muted-foreground" dir="ltr">
                    {session.host ?? '—'}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {relativeTime(session.lastEventAt)}
                  </span>
                  {url && (
                    <Button asChild variant="ghost" size="icon-xs" aria-label={t('openInPaseo')}>
                      <a href={url} target="_blank" rel="noreferrer">
                        <ExternalLink />
                      </a>
                    </Button>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}
    </IssueSection>
  );
}
