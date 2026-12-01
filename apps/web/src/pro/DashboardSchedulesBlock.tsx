'use client';

import { useTranslations } from 'next-intl';
import type { WorkspaceDashboard } from '@/lib/api/endpoints/workspaces';
import DashboardBlock from './DashboardBlock';
import { formatDateTime } from '@/utils/dates';

// The cron schedules of the workspace that fire within the next week, soonest first.
export default function DashboardSchedulesBlock({
  schedules,
  className,
}: {
  schedules: WorkspaceDashboard['schedules'];
  className?: string;
}) {
  const t = useTranslations('sections.previews.dashboard');
  return (
    <DashboardBlock
      title={t('blocks.schedules')}
      figure={String(schedules.length)}
      className={className}
    >
      {schedules.length === 0 ? (
        <p className="text-sm text-muted-foreground">—</p>
      ) : (
        <ul className="space-y-2">
          {schedules.map((schedule) => (
            <li key={schedule.id} className="flex items-baseline justify-between gap-3 text-sm">
              <span className="min-w-0 truncate">
                {schedule.name}
                <span className="text-muted-foreground"> · {schedule.agentName}</span>
              </span>
              <span className="shrink-0 text-muted-foreground">
                {schedule.nextRunAt ? formatDateTime(schedule.nextRunAt) : '—'}
              </span>
            </li>
          ))}
        </ul>
      )}
    </DashboardBlock>
  );
}
