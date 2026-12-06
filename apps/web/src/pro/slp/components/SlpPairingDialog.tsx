'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import type { SlpPairingPreview } from '@/lib/api/endpoints/slp';
import Modal from '@/components/common/overlay/Modal';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useConfirmSlpPairing, usePreviewSlpPairing } from '../services/slp.service';
import SlpPairingConfirmStep from './SlpPairingConfirmStep';

export default function SlpPairingDialog({
  teamId,
  passwordSyncEnabled,
  onClose,
}: {
  teamId: number;
  passwordSyncEnabled: boolean;
  onClose: () => void;
}) {
  const t = useTranslations('slp');
  const tCommon = useTranslations('common');
  const previewMutation = usePreviewSlpPairing(teamId);
  const confirmMutation = useConfirmSlpPairing(teamId);

  const [pairingLink, setPairingLink] = useState('');
  const [preview, setPreview] = useState<SlpPairingPreview | null>(null);

  async function inspectLink() {
    const result = await previewMutation.mutateAsync(pairingLink.trim());
    setPreview(result);
  }

  async function handleConfirm(input: { label: string; password: string }) {
    if (!preview) return;
    await confirmMutation.mutateAsync({
      pairingLink: pairingLink.trim(),
      trustFingerprint: preview.trustFingerprint,
      label: input.label.trim() || null,
      password: passwordSyncEnabled && input.password.length > 0 ? input.password : undefined,
    });
    toast.success(t('pairingSaved'));
    onClose();
  }

  return (
    <Modal title={t('pairingTitle')} description={t('pairingDescription')} onClose={onClose}>
      <div className="space-y-4 px-6 pb-6">
        {!preview ? (
          <>
            <div className="space-y-1.5">
              <Label htmlFor="slp-pairing-link">{t('pairingLinkLabel')}</Label>
              <Textarea
                id="slp-pairing-link"
                dir="ltr"
                rows={4}
                placeholder="https://paseo.example.com/#offer=..."
                value={pairingLink}
                onChange={(event) => setPairingLink(event.target.value)}
              />
              <p className="text-xs text-muted-foreground">{t('pairingLinkHint')}</p>
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={onClose}>
                {tCommon('cancel')}
              </Button>
              <Button
                disabled={!pairingLink.trim() || previewMutation.isPending}
                onClick={() => void inspectLink()}
              >
                {t('pairingPreview')}
              </Button>
            </div>
          </>
        ) : (
          <SlpPairingConfirmStep
            preview={preview}
            passwordSyncEnabled={passwordSyncEnabled}
            saving={confirmMutation.isPending}
            onBack={() => setPreview(null)}
            onConfirm={(input) => void handleConfirm(input)}
          />
        )}
      </div>
    </Modal>
  );
}
