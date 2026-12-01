'use client';

import { useState, type KeyboardEvent } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { useCreateWorkspace } from '@/services/workspaces.service';
import { workspacePath } from '@/utils/paths';
import Modal from '@/components/common/overlay/Modal';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

// Creates a workspace with the current user as its owner, then opens it. Name only:
// everything else a workspace carries is added afterwards. Mirrors NewTeamModal.
export default function NewWorkspaceModal({ onClose }: { onClose: () => void }) {
  const t = useTranslations('teams.workspace');
  const router = useRouter();
  const createWorkspace = useCreateWorkspace();
  const [name, setName] = useState('');
  const [submitted, setSubmitted] = useState(false);

  const nameError = submitted && name.trim() === '';

  function submit() {
    setSubmitted(true);
    if (createWorkspace.isPending || name.trim() === '') return;
    createWorkspace.mutate(name.trim(), {
      onSuccess: (workspace) => {
        toast.success(t('createDialog.created'));
        onClose();
        router.push(workspacePath(workspace.id));
      },
    });
  }

  function submitOnEnter(e: KeyboardEvent) {
    if (e.key === 'Enter' && !e.nativeEvent.isComposing) submit();
  }

  return (
    <Modal title={t('create')} onClose={onClose} className="pb-3">
      <div className="flex flex-col gap-4">
        <div className="space-y-1.5">
          <Label htmlFor="new-workspace-name">{t('createDialog.name')}</Label>
          <Input
            id="new-workspace-name"
            dir={name ? 'auto' : undefined}
            value={name}
            aria-invalid={nameError}
            aria-describedby={nameError ? 'new-workspace-name-error' : undefined}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={submitOnEnter}
            autoFocus
          />
          {nameError && (
            <p id="new-workspace-name-error" className="text-xs text-destructive">
              {t('createDialog.nameRequired')}
            </p>
          )}
        </div>

        <div className="flex items-center border-t pt-3">
          <Button className="ms-auto" disabled={createWorkspace.isPending} onClick={submit}>
            {t('createDialog.submit')}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
