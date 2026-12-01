'use client';

import { useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Download, Search } from 'lucide-react';
import SectionPageView from '@/components/common/page/SectionPageView';
import ListSkeleton from '@/components/common/skeleton/ListSkeleton';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useWorkspaceAuditLogQuery } from '@/services/workspaces.service';
import type { WorkspaceAuditEvent } from '@/lib/api/endpoints/workspaces';
import { formatDateTime } from '@/utils/dates';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';

const ROW_GRID = 'grid min-w-[900px] grid-cols-[16%_20%_28%_18%_18%] border-b';
const COLUMNS = ['time', 'actor', 'action', 'where', 'from'] as const;
const PERIODS = [7, 30, 90] as const;

function csvOf(rows: WorkspaceAuditEvent[]): string {
  const escape = (value: string) => `"${value.replaceAll('"', '""')}"`;
  const head = 'time,actor,action,target,client,ip';
  const lines = rows.map((row) =>
    [
      row.createdAt,
      row.actorName ?? row.actorUserId ?? '',
      row.action,
      [row.targetType, row.targetId].filter(Boolean).join(' '),
      row.client ?? '',
      row.ip ?? '',
    ]
      .map(escape)
      .join(','),
  );
  return [head, ...lines].join('\n');
}

// The workspace audit log: every significant action of the workspace, newest first,
// searchable by action, bounded to a period, exportable as the csv of what is loaded.
export default function WorkspaceAuditLogSection({ workspaceId }: { workspaceId: number }) {
  const t = useTranslations('sections.previews.auditLog');
  const [search, setSearch] = useState('');
  const [days, setDays] = useState<number>(30);
  const filter = useMemo(
    () => ({
      action: search || undefined,
      from: new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString(),
    }),
    [search, days],
  );
  const query = useWorkspaceAuditLogQuery(workspaceId, filter);
  const rows = (query.data?.pages ?? []).flatMap((page) => page.items);

  const exportCsv = () => {
    const blob = new Blob([csvOf(rows)], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `audit-log-${workspaceId}.csv`;
    link.click();
    URL.revokeObjectURL(url);
    toast.success(t('exported'));
  };

  return (
    <SectionPageView title={t('title')} description={t('description')} wide>
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-64 flex-1">
            <Search className="absolute start-2.5 top-2.5 size-4 text-muted-foreground" />
            <Input
              className="ps-8"
              placeholder={t('search')}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>
          <Select value={String(days)} onValueChange={(value) => setDays(Number(value))}>
            <SelectTrigger className="w-52">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {PERIODS.map((period) => (
                <SelectItem key={period} value={String(period)}>
                  {t('period', { days: period })}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button variant="outline" onClick={exportCsv} disabled={rows.length === 0}>
            <Download className="size-4" />
            {t('export')}
          </Button>
        </div>
        {query.isLoading ? (
          <ListSkeleton rows={6} rowClassName="h-10" />
        ) : (
          <div className="overflow-x-auto">
            <div className={cn(ROW_GRID, 'py-2 text-xs font-medium text-muted-foreground')}>
              {COLUMNS.map((column) => (
                <span key={column} className="px-3">
                  {t(`columns.${column}`)}
                </span>
              ))}
            </div>
            {rows.map((row) => (
              <div key={row.id} className={cn(ROW_GRID, 'py-2.5 text-sm')}>
                <span className="truncate px-3 text-muted-foreground">
                  {formatDateTime(row.createdAt)}
                </span>
                <span className="truncate px-3">
                  {row.actorName ?? row.actorUserId ?? t('formerUser')}
                </span>
                <span className="truncate px-3">{row.action}</span>
                <span className="truncate px-3 text-muted-foreground">
                  {[row.targetType, row.targetId].filter(Boolean).join(' ') || '—'}
                </span>
                <span className="truncate px-3 text-muted-foreground">{row.client ?? '—'}</span>
              </div>
            ))}
            {rows.length === 0 && (
              <p className="px-3 py-6 text-sm text-muted-foreground">{t('empty')}</p>
            )}
          </div>
        )}
        {query.hasNextPage && (
          <div className="flex justify-center">
            <Button
              variant="outline"
              size="sm"
              disabled={query.isFetchingNextPage}
              onClick={() => query.fetchNextPage()}
            >
              {t('loadMore')}
            </Button>
          </div>
        )}
      </div>
    </SectionPageView>
  );
}
