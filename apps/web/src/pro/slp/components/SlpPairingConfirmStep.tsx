'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import type { SlpPairingPreview } from '@/lib/api/endpoints/slp';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

export default function SlpPairingConfirmStep({
  preview,
  passwordSyncEnabled,
  saving,
  onBack,
  onConfirm,
}: {
  preview: SlpPairingPreview;
  passwordSyncEnabled: boolean;
  saving: boolean;
  onBack: () => void;
  onConfirm: (input: { label: string; password: string }) => void;
}) {
  const t = useTranslations('slp');
  const tCommon = useTranslations('common');
  const [label, setLabel] = useState('');
  const [password, setPassword] = useState('');
  const [trusted, setTrusted] = useState(false);

  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <Label htmlFor="slp-pairing-label">{t('pairingLabelInput')}</Label>
        <Input
          id="slp-pairing-label"
          autoFocus
          value={label}
          onChange={(event) => setLabel(event.target.value)}
          placeholder={t('pairingLabelPlaceholder')}
        />
        <p className="text-xs text-muted-foreground">{t('pairingLabelHint')}</p>
      </div>

      <div className="space-y-2 rounded-md border p-3 text-sm">
        <div className="flex justify-between gap-2">
          <span className="text-muted-foreground">{t('paseoServerId')}</span>
          <span dir="ltr" className="font-mono">
            {preview.serverId}
          </span>
        </div>
        <div className="flex justify-between gap-2">
          <span className="text-muted-foreground">{t('pairingRelayEndpoint')}</span>
          <span dir="ltr" className="font-mono">
            {preview.useTls ? 'wss://' : 'ws://'}
            {preview.relayEndpoint}
          </span>
        </div>
        {preview.minimumSecurityMode && (
          <div className="flex justify-between gap-2">
            <span className="text-muted-foreground">{t('pairingSecurityMode')}</span>
            <span dir="ltr" className="font-mono">
              {preview.minimumSecurityMode}
            </span>
          </div>
        )}
        <div className="space-y-1">
          <span className="block text-muted-foreground">{t('pairingFingerprint')}</span>
          <code
            dir="ltr"
            className="block rounded bg-muted px-2 py-1.5 font-mono text-xs break-all"
          >
            {preview.trustFingerprint}
          </code>
        </div>
      </div>

      {passwordSyncEnabled && (
        <div className="space-y-1.5">
          <Label htmlFor="slp-pairing-password">{t('pairingPasswordInput')}</Label>
          <Input
            id="slp-pairing-password"
            type="password"
            dir="ltr"
            autoComplete="new-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
        </div>
      )}

      <label className="flex items-start gap-2 text-sm">
        <Checkbox checked={trusted} onCheckedChange={(checked) => setTrusted(checked === true)} />
        <span>{t('pairingConfirmTrust')}</span>
      </label>

      <div className="flex justify-end gap-2">
        <Button variant="outline" onClick={onBack} disabled={saving}>
          {t('pairingBack')}
        </Button>
        <Button disabled={!trusted || saving} onClick={() => onConfirm({ label, password })}>
          {saving ? tCommon('saving') : t('pairingSaveHost')}
        </Button>
      </div>
    </div>
  );
}
