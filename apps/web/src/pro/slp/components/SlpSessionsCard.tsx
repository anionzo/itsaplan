'use client';

import { useTranslations } from 'next-intl';
import type { SlpSession } from '@/lib/api/endpoints/slp';
import { slpStateKey } from '../utils/slpState';
import { useRelativeTime } from '@/context/relativeTimeContext';
import { Badge } from '@/components/ui/badge';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';

export default function SlpSessionsCard({
  sessions,
  selected,
  onSelect,
}: {
  sessions: SlpSession[];
  selected: string | null;
  onSelect: (session: SlpSession) => void;
}) {
  const t = useTranslations('slp');
  const relativeTime = useRelativeTime();
  if (sessions.length === 0)
    return <p className="text-sm text-muted-foreground">{t('noSessions')}</p>;

  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>{t('state')}</TableHead>
          <TableHead>{t('name')}</TableHead>
          <TableHead>{t('role')}</TableHead>
          <TableHead>{t('project')}</TableHead>
          <TableHead>{t('host')}</TableHead>
          <TableHead>{t('providerModel')}</TableHead>
          <TableHead>{t('task')}</TableHead>
          <TableHead>{t('issueLink')}</TableHead>
          <TableHead>{t('lastEvent')}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {sessions.map((session) => {
          const key = `${session.hubId}:${session.agentId}`;
          return (
            <TableRow
              key={key}
              data-state={selected === key ? 'selected' : undefined}
              className="cursor-pointer"
              onClick={() => onSelect(session)}
            >
              <TableCell>
                <Badge variant="secondary">{t(slpStateKey(session.state))}</Badge>
              </TableCell>
              <TableCell className="max-w-44 truncate font-medium">
                {session.name ?? session.agentId}
              </TableCell>
              <TableCell>{session.role ?? '—'}</TableCell>
              <TableCell>{session.projectKey ?? '—'}</TableCell>
              <TableCell dir="ltr">{session.host ?? '—'}</TableCell>
              <TableCell>
                {[session.provider, session.model].filter(Boolean).join(' / ') || '—'}
              </TableCell>
              <TableCell className="max-w-64 truncate" dir="auto">
                {session.taskRef ?? '—'}
              </TableCell>
              <TableCell className="max-w-40 truncate">{session.issueKey ?? '—'}</TableCell>
              <TableCell className="text-muted-foreground">
                {relativeTime(session.lastEventAt)}
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}
