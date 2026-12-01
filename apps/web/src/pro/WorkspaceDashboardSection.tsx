'use client';

import { useTranslations } from 'next-intl';
import { useWorkspaceDashboardQuery } from '@/services/workspaces.service';
import SectionPageView from '@/components/common/page/SectionPageView';
import ListSkeleton from '@/components/common/skeleton/ListSkeleton';
import { formatCount } from './format';
import { formatSize } from '@/utils/fileSize';
import DashboardAgentsBlock from './DashboardAgentsBlock';
import DashboardSchedulesBlock from './DashboardSchedulesBlock';
import DashboardTimeBlock from './DashboardTimeBlock';
import DashboardFlowBlock from './DashboardFlowBlock';
import DashboardProjectsBlock from './DashboardProjectsBlock';
import DashboardTeamsBlock from './DashboardTeamsBlock';

const SUMMARY = ['teams', 'projects', 'people', 'agents'] as const;

// The workspace overview: summary counts on a strip, then a twelve-column grid of
// blocks — agents, scheduled runs, time logged, issue flow, active projects and
// active teams. Empty blocks render their zeros; none is hidden.
export default function WorkspaceDashboardSection({ workspaceId }: { workspaceId: number }) {
  const t = useTranslations('sections.previews.dashboard');
  const query = useWorkspaceDashboardQuery(workspaceId);
  const data = query.data;

  return (
    <SectionPageView title={t('title')} description={t('description')} wide>
      {query.isLoading || !data ? (
        <ListSkeleton rows={4} rowClassName="h-24" />
      ) : (
        <div className="flex flex-col gap-10">
          <div className="flex flex-wrap gap-y-4 rounded-xl bg-muted/50 py-4">
            <div className="grid min-w-0 flex-[4_1_440px] grid-cols-4 gap-4 px-6">
              {SUMMARY.map((key) => (
                <div key={key} className="min-w-0 space-y-1.5">
                  <p className="text-2xl font-semibold">{formatCount(data.summary[key])}</p>
                  <p className="truncate text-sm text-muted-foreground">{t(`summary.${key}`)}</p>
                </div>
              ))}
            </div>
            <div className="grid min-w-0 flex-[2_1_240px] grid-cols-2 gap-4 border-s border-border/60 px-6">
              <div className="min-w-0 space-y-1.5">
                <p className="text-2xl font-semibold">{formatCount(data.summary.openIssues)}</p>
                <p className="truncate text-sm text-muted-foreground">{t('summary.openIssues')}</p>
              </div>
              <div className="min-w-0 space-y-1.5">
                <p className="text-2xl font-semibold">{formatSize(data.summary.storageBytes)}</p>
                <p className="truncate text-sm text-muted-foreground">{t('summary.storage')}</p>
              </div>
            </div>
          </div>
          <div className="grid gap-x-12 gap-y-10 lg:grid-cols-12">
            <DashboardAgentsBlock agents={data.agents} className="lg:col-span-7" />
            <DashboardSchedulesBlock schedules={data.schedules} className="lg:col-span-5" />
            <DashboardTimeBlock timeLogged={data.timeLogged} className="lg:col-span-7" />
            <DashboardFlowBlock issueFlow={data.issueFlow} className="lg:col-span-5" />
            <DashboardProjectsBlock projects={data.activeProjects} className="lg:col-span-7" />
            <DashboardTeamsBlock teams={data.activeTeams} className="lg:col-span-5" />
          </div>
        </div>
      )}
    </SectionPageView>
  );
}
