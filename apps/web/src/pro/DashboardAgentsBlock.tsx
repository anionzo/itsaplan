'use client';

import { CartesianGrid, Line, LineChart, XAxis } from 'recharts';
import { useTranslations } from 'next-intl';
import type { WorkspaceDashboard } from '@/lib/api/endpoints/workspaces';
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from '@/components/ui/chart';
import DashboardBlock from './DashboardBlock';
import { formatCount } from './format';

const config: ChartConfig = {
  input: { label: 'Input', color: '#6366f1' },
  output: { label: 'Output', color: '#f59e0b' },
};

// Input and output tokens per day over the last 30 days, across the internal agents
// of the workspace.
export default function DashboardAgentsBlock({
  agents,
  className,
}: {
  agents: WorkspaceDashboard['agents'];
  className?: string;
}) {
  const t = useTranslations('sections.previews.dashboard');
  const total = formatCount(agents.totals.inputTokens + agents.totals.outputTokens);
  const chartData = agents.tokensPerDay.map((day) => ({
    label: day.day.slice(5),
    input: day.inputTokens,
    output: day.outputTokens,
  }));
  return (
    <DashboardBlock title={t('blocks.agents')} figure={total} className={className}>
      {chartData.length === 0 ? (
        <p className="text-sm text-muted-foreground">0</p>
      ) : (
        <ChartContainer dir="ltr" config={config} className="h-[160px] w-full">
          <LineChart data={chartData}>
            <CartesianGrid vertical={false} />
            <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={8} fontSize={11} />
            <ChartTooltip
              content={<ChartTooltipContent formatter={(v) => formatCount(Number(v))} />}
            />
            <Line
              dataKey="input"
              type="monotone"
              stroke="var(--color-input)"
              strokeWidth={2}
              dot={false}
            />
            <Line
              dataKey="output"
              type="monotone"
              stroke="var(--color-output)"
              strokeWidth={2}
              dot={false}
            />
          </LineChart>
        </ChartContainer>
      )}
    </DashboardBlock>
  );
}
