'use client';

import { useNow, useTranslations } from 'next-intl';
import type { SlpHub } from '@/lib/api/endpoints/slp';
import { useRelativeTime } from '@/context/relativeTimeContext';
import { slpStateKey } from '../utils/slpState';
import { Pencil } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';

const DAY_MS = 24 * 60 * 60 * 1000;

export default function SlpHubsCard({
  hubs,
  canEdit,
  onEdit,
}: {
  hubs: SlpHub[];
  canEdit: boolean;
  onEdit: (hub: SlpHub) => void;
}) {
  const t = useTranslations('slp');
  const relativeTime = useRelativeTime();
  const now = useNow({ updateInterval: 60_000 });
  const newestToolkit = hubs.find((hub) => hub.toolkitCommit)?.toolkitCommit ?? null;

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('hubs')}</CardTitle>
        <CardDescription>{t('hubsDescription')}</CardDescription>
      </CardHeader>
      <CardContent>
        {hubs.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('noHubs')}</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('name')}</TableHead>
                <TableHead>{t('host')}</TableHead>
                <TableHead>{t('os')}</TableHead>
                <TableHead>{t('toolkit')}</TableHead>
                <TableHead>{t('sessions')}</TableHead>
                <TableHead>{t('lastSeen')}</TableHead>
                {canEdit && <TableHead />}
              </TableRow>
            </TableHeader>
            <TableBody>
              {hubs.map((hub) => {
                const offline = now.getTime() - new Date(hub.lastSeenAt).getTime() > DAY_MS;
                const counts = Object.entries(hub.sessionCounts)
                  .map(([state, count]) => `${t(slpStateKey(state))}: ${count}`)
                  .join(' · ');
                return (
                  <TableRow key={hub.id}>
                    <TableCell className="font-medium">{hub.name}</TableCell>
                    <TableCell dir="ltr">{hub.host}</TableCell>
                    <TableCell>{hub.os}</TableCell>
                    <TableCell dir="ltr">
                      <div className="flex items-center gap-2">
                        <span>{hub.toolkitCommit?.slice(0, 12) ?? '—'}</span>
                        {newestToolkit &&
                          hub.toolkitCommit &&
                          hub.toolkitCommit !== newestToolkit && (
                            <Badge variant="outline">{t('outdated')}</Badge>
                          )}
                      </div>
                    </TableCell>
                    <TableCell>{counts || '—'}</TableCell>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        <Badge variant={offline ? 'destructive' : 'secondary'}>
                          {offline ? t('offline') : t('online')}
                        </Badge>
                        <span className="text-muted-foreground">
                          {relativeTime(hub.lastSeenAt)}
                        </span>
                      </div>
                    </TableCell>
                    {canEdit && (
                      <TableCell className="text-end">
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          onClick={() => onEdit(hub)}
                          aria-label={t('editHub')}
                        >
                          <Pencil />
                        </Button>
                      </TableCell>
                    )}
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}
