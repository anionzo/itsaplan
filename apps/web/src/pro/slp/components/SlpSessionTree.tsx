'use client';

import { useTranslations } from 'next-intl';
import type { SlpSession } from '@/lib/api/endpoints/slp';
import { slpStateKey } from '../utils/slpState';
import { useRelativeTime } from '@/context/relativeTimeContext';
import { useSlpSessionTreeQuery } from '../services/slp.service';
import { Badge } from '@/components/ui/badge';

function depthOf(row: SlpSession, rows: SlpSession[], rootId: string): number {
  const byId = new Map(rows.map((entry) => [entry.agentId, entry]));
  let depth = row.agentId === rootId ? 0 : 1;
  let parent = row.parentAgentId;
  const seen = new Set([row.agentId]);
  while (parent && parent !== rootId && byId.has(parent) && !seen.has(parent)) {
    seen.add(parent);
    depth += 1;
    parent = byId.get(parent)?.parentAgentId ?? null;
  }
  return depth;
}

export default function SlpSessionTree({
  teamId,
  hubId,
  agentId,
}: {
  teamId: number;
  hubId: string;
  agentId: string;
}) {
  const t = useTranslations('slp');
  const relativeTime = useRelativeTime();
  const { data, isLoading, isError } = useSlpSessionTreeQuery(teamId, hubId, agentId);
  if (isLoading) return <p className="text-sm text-muted-foreground">{t('loadingTree')}</p>;
  if (isError || !data) return <p className="text-sm text-destructive">{t('treeFailed')}</p>;

  const rows = [data.session, ...data.descendants];
  return (
    <div className="space-y-1" dir="ltr">
      {data.ancestors.map((row) => (
        <div key={row.agentId} className="text-sm text-muted-foreground">
          {row.name ?? row.agentId} <span className="text-xs">({row.role ?? row.state})</span>
        </div>
      ))}
      {rows.map((row) => {
        const depth = depthOf(row, rows, data.session.agentId);
        return (
          <div
            key={row.agentId}
            className="flex items-center gap-2 rounded-md border px-2 py-1.5 text-sm"
            style={{ marginInlineStart: depth * 20 }}
          >
            <Badge variant={row.agentId === data.session.agentId ? 'default' : 'secondary'}>
              {t(slpStateKey(row.state))}
            </Badge>
            <span className="min-w-0 flex-1 truncate font-medium">{row.name ?? row.agentId}</span>
            <span className="text-xs text-muted-foreground">{row.role ?? '—'}</span>
            <span className="text-xs text-muted-foreground">{relativeTime(row.lastEventAt)}</span>
          </div>
        );
      })}
    </div>
  );
}
