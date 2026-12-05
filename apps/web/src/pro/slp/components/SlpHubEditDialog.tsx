'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import type { SlpHub } from '@/lib/api/endpoints/slp';
import Modal from '@/components/common/overlay/Modal';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { usePatchSlpHub } from '../services/slp.service';

export default function SlpHubEditDialog({
  teamId,
  hub,
  onClose,
}: {
  teamId: number;
  hub: SlpHub;
  onClose: () => void;
}) {
  const t = useTranslations('slp');
  const tCommon = useTranslations('common');
  const patch = usePatchSlpHub(teamId);
  const [serverId, setServerId] = useState(hub.paseoServerId ?? '');
  const [baseUrl, setBaseUrl] = useState(hub.paseoAppBaseUrl ?? '');
  const [clearOwnerKey, setClearOwnerKey] = useState(false);

  async function save() {
    await patch.mutateAsync({
      hubId: hub.id,
      patch: {
        paseoServerId: serverId.trim() || null,
        paseoAppBaseUrl: baseUrl.trim() || null,
        clearOwnerKey,
      },
    });
    onClose();
  }

  return (
    <Modal title={t('editHub')} description={t('editHubDescription')} onClose={onClose}>
      <div className="space-y-4 px-6 pb-6">
        <div className="space-y-1.5">
          <Label htmlFor="slp-server-id">{t('paseoServerId')}</Label>
          <Input
            id="slp-server-id"
            value={serverId}
            onChange={(event) => setServerId(event.target.value)}
            dir="ltr"
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="slp-app-base-url">{t('paseoAppBaseUrl')}</Label>
          <Input
            id="slp-app-base-url"
            value={baseUrl}
            onChange={(event) => setBaseUrl(event.target.value)}
            placeholder="https://app.paseo.sh"
            dir="ltr"
          />
        </div>
        <label className="flex items-start gap-2 text-sm">
          <Checkbox
            checked={clearOwnerKey}
            onCheckedChange={(checked) => setClearOwnerKey(checked === true)}
          />
          <span>
            <span className="block font-medium">{t('clearOwnerKey')}</span>
            <span className="text-muted-foreground">{t('clearOwnerKeyDescription')}</span>
          </span>
        </label>
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>
            {tCommon('cancel')}
          </Button>
          <Button onClick={() => void save()} disabled={patch.isPending}>
            {patch.isPending ? tCommon('saving') : tCommon('save')}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
