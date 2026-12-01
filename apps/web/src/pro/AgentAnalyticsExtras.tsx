'use client';

import { useTranslations } from 'next-intl';
import type { AgentAnalyticsScope } from '@/lib/api/endpoints/agentAnalytics';
import {
  useTeamAgentAnalyticsQuery,
  useWorkspaceAgentAnalyticsQuery,
} from '@/services/agentAnalytics.service';
import UsageBreakdown from '@/features/agent-analytics/components/UsageBreakdown';
import AnalyticsToolsPanel from './AnalyticsToolsPanel';
import AnalyticsLatencyPanel from './AnalyticsLatencyPanel';
import { formatCount } from '@/features/agent-analytics/utils/format';

// The pro panels below the CE ones, over the same scope and window: spend by person,
// trigger and schedule, tool calls, and run time. The workflow panel waits for the
// workflows feature. Trigger and person labels are raw keys — the trigger enum is
// stable api vocabulary, and a person without a user row keeps an empty name.
export default function AgentAnalyticsExtras({
  scope,
  days,
}: {
  scope: AgentAnalyticsScope;
  days: number;
}) {
  const t = useTranslations('agentAnalytics.preview');
  const teamQuery = useTeamAgentAnalyticsQuery(
    'teamId' in scope ? scope.teamId : null,
    days,
    'teamId' in scope ? scope.projectIds : [],
  );
  const workspaceQuery = useWorkspaceAgentAnalyticsQuery(
    'workspaceId' in scope ? scope.workspaceId : null,
    days,
  );
  const data = 'teamId' in scope ? teamQuery.data : workspaceQuery.data;
  if (!data) return null;

  const empty = formatCount(0);
  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <UsageBreakdown
        title={t('byPerson.title')}
        description={t('byPerson.description')}
        empty={empty}
        items={data.byPerson.map((row) => ({
          ...row,
          key: row.userId,
          label: row.name || row.userId,
        }))}
        total={data.totals}
      />
      <UsageBreakdown
        title={t('byTrigger.title')}
        description={t('byTrigger.description')}
        empty={empty}
        items={data.byTrigger.map((row) => ({ ...row, key: row.trigger, label: row.trigger }))}
        total={data.totals}
      />
      <UsageBreakdown
        title={t('bySchedule.title')}
        description={t('bySchedule.description')}
        empty={empty}
        items={data.bySchedule.map((row) => ({
          ...row,
          key: String(row.scheduleId),
          label: row.name || `#${row.scheduleId}`,
        }))}
        total={data.totals}
      />
      <AnalyticsToolsPanel tools={data.tools} empty={empty} />
      <AnalyticsLatencyPanel latency={data.latency} empty={empty} />
    </div>
  );
}
