'use client';

import { useTranslations } from 'next-intl';
import type { WorkspaceDashboard } from '@/lib/api/endpoints/workspaces';
import DashboardBlock from './DashboardBlock';
import { formatDateTime } from '@/utils/dates';

// The five teams activity touched last, across the whole workspace.
export default function DashboardTeamsBlock({
  teams,
  className,
}: {
  teams: WorkspaceDashboard['activeTeams'];
  className?: string;
}) {
  const t = useTranslations('sections.previews.dashboard');
  return (
    <DashboardBlock title={t('blocks.teams')} figure={String(teams.length)} className={className}>
      {teams.length === 0 ? (
        <p className="text-sm text-muted-foreground">—</p>
      ) : (
        <ul className="space-y-2">
          {teams.map((team) => (
            <li key={team.id} className="flex items-baseline justify-between gap-3 text-sm">
              <span className="min-w-0 truncate">{team.name}</span>
              <span className="shrink-0 text-muted-foreground">
                {team.lastActivityAt ? formatDateTime(team.lastActivityAt) : '—'}
              </span>
            </li>
          ))}
        </ul>
      )}
    </DashboardBlock>
  );
}
