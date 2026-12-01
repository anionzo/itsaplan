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
  hours: { label: 'Hours', color: '#6366f1' },
};

// Hours logged on issues per day over the last 30 days, in every project of the
// workspace that has time logging on.
export default function DashboardTimeBlock({
  timeLogged,
  className,
}: {
  timeLogged: WorkspaceDashboard['timeLogged'];
  className?: string;
}) {
  const t = useTranslations('sections.previews.dashboard');
  const totalMinutes = timeLogged.reduce((sum, day) => sum + day.minutes, 0);
  const chartData = timeLogged.map((day) => ({
    label: day.day.slice(5),
    hours: Math.round((day.minutes / 60) * 10) / 10,
  }));
  return (
    <DashboardBlock
      title={t('blocks.time')}
      figure={`${Math.round((totalMinutes / 60) * 10) / 10}h`}
      className={className}
    >
      {chartData.length === 0 ? (
        <p className="text-sm text-muted-foreground">0</p>
      ) : (
        <ChartContainer dir="ltr" config={config} className="h-[160px] w-full">
          <BarChart data={chartData}>
            <CartesianGrid vertical={false} />
            <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={8} fontSize={11} />
            <ChartTooltip content={<ChartTooltipContent />} />
            <Bar dataKey="hours" fill="var(--color-hours)" radius={2} />
          </BarChart>
        </ChartContainer>
      )}
    </DashboardBlock>
  );
}
