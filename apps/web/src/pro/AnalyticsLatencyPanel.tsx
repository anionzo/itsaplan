'use client';

import { CartesianGrid, Line, LineChart, XAxis } from 'recharts';
import { useTranslations } from 'next-intl';
import Panel from '@/features/agent-analytics/components/Panel';
import PanelEmpty from '@/features/agent-analytics/components/PanelEmpty';
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from '@/components/ui/chart';

const config: ChartConfig = {
  median: { label: 'Median', color: '#6366f1' },
  p95: { label: 'p95', color: '#f59e0b' },
};

function formatMs(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  return `${Math.round((ms / 1000) * 10) / 10}s`;
}

// How long a run takes: the median and the 95th percentile of run durations per day.
export default function AnalyticsLatencyPanel({
  latency,
  empty,
}: {
  latency: { day: string; medianMs: number; p95Ms: number }[];
  empty: string;
}) {
  const t = useTranslations('agentAnalytics.preview.latency');
  const chartData = latency.map((day) => ({
    label: day.day.slice(5),
    median: day.medianMs,
    p95: day.p95Ms,
  }));
  const latest = latency[latency.length - 1];
  return (
    <Panel
      title={t('title')}
      description={t('description')}
      value={latest ? formatMs(latest.medianMs) : undefined}
      valueLabel=""
    >
      {chartData.length === 0 ? (
        <PanelEmpty label={empty} />
      ) : (
        <ChartContainer dir="ltr" config={config} className="h-[180px] w-full">
          <LineChart data={chartData}>
            <CartesianGrid vertical={false} />
            <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={8} fontSize={11} />
            <ChartTooltip
              content={<ChartTooltipContent formatter={(v) => formatMs(Number(v))} />}
            />
            <Line
              dataKey="median"
              type="monotone"
              stroke="var(--color-median)"
              strokeWidth={2}
              dot={false}
            />
            <Line
              dataKey="p95"
              type="monotone"
              stroke="var(--color-p95)"
              strokeWidth={2}
              dot={false}
            />
          </LineChart>
        </ChartContainer>
      )}
    </Panel>
  );
}
