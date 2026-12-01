'use client';

import { useTranslations } from 'next-intl';
import type { WorkspaceDashboard } from '@/lib/api/endpoints/workspaces';
import DashboardBlock from './DashboardBlock';
import { formatDateTime } from '@/utils/dates';

// The five projects activity touched last, by the newest issue activity of each.
export default function DashboardProjectsBlock({
  projects,
  className,
}: {
  projects: WorkspaceDashboard['activeProjects'];
  className?: string;
}) {
  const t = useTranslations('sections.previews.dashboard');
  return (
    <DashboardBlock
      title={t('blocks.projects')}
      figure={String(projects.length)}
      className={className}
    >
      {projects.length === 0 ? (
        <p className="text-sm text-muted-foreground">—</p>
      ) : (
        <ul className="space-y-2">
          {projects.map((project) => (
            <li key={project.id} className="flex items-baseline justify-between gap-3 text-sm">
              <span className="min-w-0 truncate">
                <span className="text-muted-foreground">{project.key}</span> {project.name}
              </span>
              <span className="shrink-0 text-muted-foreground">
                {project.lastActivityAt ? formatDateTime(project.lastActivityAt) : '—'}
              </span>
            </li>
          ))}
        </ul>
      )}
    </DashboardBlock>
  );
}
