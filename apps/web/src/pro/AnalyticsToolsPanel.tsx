'use client';

import { useTranslations } from 'next-intl';
import Panel from '@/features/agent-analytics/components/Panel';
import BarList from '@/features/agent-analytics/components/BarList';
import { formatCount } from '@/features/agent-analytics/utils/format';

// The tools the runs of the window called, most called first, with how many of the
// calls failed beside the count.
export default function AnalyticsToolsPanel({
  tools,
  empty,
}: {
  tools: { tool: string; calls: number; failures: number }[];
  empty: string;
}) {
  const t = useTranslations('agentAnalytics.preview.tools');
  const total = tools.reduce((sum, tool) => sum + tool.calls, 0);
  return (
    <Panel
      title={t('title')}
      description={t('description')}
      value={formatCount(total)}
      valueLabel=""
    >
      <BarList
        rows={tools.map((tool) => ({
          key: tool.tool,
          label: tool.tool,
          value: tool.calls,
          trailing:
            tool.failures > 0
              ? `${formatCount(tool.calls)} · ${formatCount(tool.failures)} ✕`
              : formatCount(tool.calls),
        }))}
        empty={empty}
      />
    </Panel>
  );
}
