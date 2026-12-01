'use client';

import { Bar, BarChart, CartesianGrid, XAxis } from 'recharts';
import { useTranslations } from 'next-intl';
import type { WorkspaceDashboard } from '@/lib/api/endpoints/workspaces';
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from '@/components/ui/chart';
import DashboardBlock from './DashboardBlock';

const config: ChartConfig = {
  created: { label: 'Created', color: '#6366f1' },
  closed: { label: 'Closed', color: '#22c55e' },
};

// Issues created and closed per week over the last five weeks. A thin week bars at
// zero rather than leaving the chart empty.
export default function DashboardFlowBlock({
  issueFlow,
  className,
}: {
  issueFlow: WorkspaceDashboard['issueFlow'];
  className?: string;
}) {
  const t = useTranslations('sections.previews.dashboard');
  const chartData = issueFlow.map((week) => ({
    label: week.week.slice(5, 10),
    created: week.created,
    closed: week.closed,
  }));
  return (
    <DashboardBlock title={t('blocks.flow')} className={className}>
      {chartData.length === 0 ? (
        <p className="text-sm text-muted-foreground">0</p>
      ) : (
        <ChartContainer dir="ltr" config={config} className="h-[160px] w-full">
          <BarChart data={chartData}>
            <CartesianGrid vertical={false} />
            <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={8} fontSize={11} />
            <ChartTooltip content={<ChartTooltipContent />} />
            <Bar dataKey="created" fill="var(--color-created)" radius={2} />
            <Bar dataKey="closed" fill="var(--color-closed)" radius={2} />
          </BarChart>
        </ChartContainer>
      )}
    </DashboardBlock>
  );
}
