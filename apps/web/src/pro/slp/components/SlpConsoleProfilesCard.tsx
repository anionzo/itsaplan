'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { KeyRound, Pencil, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import type { SlpConsoleProfile } from '@/lib/api/endpoints/slp';
import { useRelativeTime } from '@/context/relativeTimeContext';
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
import {
  useDeleteSlpConsoleProfile,
  useSlpConsoleProfilesQuery,
  useSlpConsoleQuery,
} from '../services/slp.service';
import SlpPairingDialog from './SlpPairingDialog';
import SlpProfileRenameDialog from './SlpProfileRenameDialog';

export default function SlpConsoleProfilesCard({
  teamId,
  canEdit,
}: {
  teamId: number;
  canEdit: boolean;
}) {
  const t = useTranslations('slp');
  const tCommon = useTranslations('common');
  const relativeTime = useRelativeTime();
  const config = useSlpConsoleQuery(teamId);
  const profiles = useSlpConsoleProfilesQuery(teamId);
  const remove = useDeleteSlpConsoleProfile(teamId);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingProfile, setEditingProfile] = useState<SlpConsoleProfile | null>(null);

  async function handleDelete(profileId: string) {
    await remove.mutateAsync(profileId);
    toast.success(t('pairingDeleted'));
  }

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle>{t('consoleProfiles')}</CardTitle>
            <CardDescription>{t('consoleProfilesDescription')}</CardDescription>
          </div>
          {canEdit && (
            <Button size="sm" onClick={() => setDialogOpen(true)}>
              <Plus className="size-4" />
              {t('pairingAddHost')}
            </Button>
          )}
        </div>
      </CardHeader>
      <CardContent>
        {profiles.isPending ? (
          <p className="text-sm text-muted-foreground">{tCommon('loading')}</p>
        ) : profiles.isError ? (
          <p className="text-sm text-destructive">{t('consoleProfilesFailed')}</p>
        ) : !profiles.data || profiles.data.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('consoleProfilesEmpty')}</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('name')}</TableHead>
                <TableHead>{t('paseoServerId')}</TableHead>
                <TableHead>{t('pairingFingerprint')}</TableHead>
                <TableHead>{t('pairingPasswordColumn')}</TableHead>
                <TableHead>{t('pairingTrustedAt')}</TableHead>
                {canEdit && <TableHead />}
              </TableRow>
            </TableHeader>
            <TableBody>
              {profiles.data.map((profile) => (
                <TableRow key={profile.id}>
                  <TableCell className="font-medium">{profile.label ?? profile.serverId}</TableCell>
                  <TableCell dir="ltr" className="font-mono text-xs">
                    {profile.serverId}
                  </TableCell>
                  <TableCell
                    dir="ltr"
                    className="font-mono text-xs"
                    title={profile.trustFingerprint}
                  >
                    {profile.trustFingerprint.slice(0, 16)}…
                  </TableCell>
                  <TableCell>
                    {profile.hasPassword ? (
                      <Badge
                        variant={config.data?.passwordSyncEnabled ? 'secondary' : 'outline'}
                        className="gap-1"
                      >
                        <KeyRound className="size-3" />
                        {t('pairingPasswordSaved')}
                      </Badge>
                    ) : (
                      '—'
                    )}
                  </TableCell>
                  <TableCell className="text-muted-foreground">
                    {profile.trustedAt ? relativeTime(profile.trustedAt) : '—'}
                  </TableCell>
                  {canEdit && (
                    <TableCell className="text-end">
                      <div className="flex justify-end gap-1">
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          onClick={() => setEditingProfile(profile)}
                          aria-label={t('pairingEditHost')}
                        >
                          <Pencil />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          disabled={remove.isPending}
                          onClick={() => void handleDelete(profile.id)}
                          aria-label={t('pairingDeleteHost')}
                        >
                          <Trash2 />
                        </Button>
                      </div>
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
        {dialogOpen && (
          <SlpPairingDialog
            teamId={teamId}
            passwordSyncEnabled={config.data?.passwordSyncEnabled ?? false}
            onClose={() => setDialogOpen(false)}
          />
        )}
        {editingProfile && (
          <SlpProfileRenameDialog
            teamId={teamId}
            profile={editingProfile}
            onClose={() => setEditingProfile(null)}
          />
        )}
      </CardContent>
    </Card>
  );
}
