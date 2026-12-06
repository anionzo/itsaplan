'use client';

import { useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import type { SlpConsoleProfile } from '@/lib/api/endpoints/slp';
import Modal from '@/components/common/overlay/Modal';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { usePatchSlpConsoleProfile } from '../services/slp.service';

export default function SlpProfileRenameDialog({
  teamId,
  profile,
  onClose,
}: {
  teamId: number;
  profile: SlpConsoleProfile;
  onClose: () => void;
}) {
  const t = useTranslations('slp');
  const tCommon = useTranslations('common');
  const patch = usePatchSlpConsoleProfile(teamId);
  const [label, setLabel] = useState(profile.label ?? '');

  async function save(event: FormEvent) {
    event.preventDefault();
    await patch.mutateAsync({
      profileId: profile.id,
      label: label.trim() || null,
    });
    toast.success(t('pairingUpdated'));
    onClose();
  }

  return (
    <Modal
      title={t('pairingEditTitle')}
      description={t('pairingEditDescription')}
      onClose={onClose}
    >
      <form onSubmit={(event) => void save(event)} className="space-y-4 px-6 pb-6">
        <div className="space-y-1.5">
          <Label htmlFor="slp-profile-rename-label">{t('pairingLabelInput')}</Label>
          <Input
            id="slp-profile-rename-label"
            autoFocus
            value={label}
            onChange={(event) => setLabel(event.target.value)}
            placeholder={profile.serverId}
          />
          <p className="text-xs text-muted-foreground">{t('pairingLabelHint')}</p>
        </div>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose} disabled={patch.isPending}>
            {tCommon('cancel')}
          </Button>
          <Button type="submit" disabled={patch.isPending}>
            {patch.isPending ? tCommon('saving') : tCommon('save')}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
