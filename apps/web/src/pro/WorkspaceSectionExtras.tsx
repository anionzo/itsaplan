'use client';

import { useState } from 'react';
import { ArrowRightLeft } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import type { Workspace, WorkspaceManager } from '@/lib/api/endpoints/workspaces';
import { useTransferWorkspace, useWorkspaceManagersQuery } from '@/services/workspaces.service';
import ConfirmDialog from '@/components/common/overlay/ConfirmDialog';
import Avatar from '@/components/common/Avatar';
import { Button } from '@/components/ui/button';

// Below the content of a workspace settings page, by its slug. On 'managers' the owner
// gets the transfer-ownership control: the api route is mounted by this build, and the
// service refuses anyone but an admin of the workspace.
export default function WorkspaceSectionExtras({
  slug,
  workspace,
}: {
  slug: string;
  workspace: Workspace;
}) {
  if (slug !== 'managers' || workspace.role !== 'owner') return null;
  return <TransferOwnershipCard workspaceId={workspace.id} />;
}

function TransferOwnershipCard({ workspaceId }: { workspaceId: number }) {
  const t = useTranslations('teams.workspace');
  const managers = useWorkspaceManagersQuery(workspaceId).data ?? [];
  const admins = managers.filter((manager) => manager.role === 'admin');
  const [target, setTarget] = useState<WorkspaceManager | null>(null);
  const transfer = useTransferWorkspace(workspaceId);

  return (
    <div className="mt-8 max-w-xl rounded-xl border p-5">
      <h3 className="text-sm font-medium">{t('managers.transferTitle')}</h3>
      <p className="mt-1 text-xs text-muted-foreground">{t('managers.transferDescription')}</p>
      {admins.length === 0 ? (
        <p className="mt-3 text-xs text-muted-foreground">{t('managers.noAdmins')}</p>
      ) : (
        <div className="mt-3 flex flex-col gap-1.5">
          {admins.map((admin) => (
            <div key={admin.userId} className="flex items-center gap-2.5">
              <Avatar
                name={admin.name || admin.email}
                image={admin.image}
                className="size-7 shrink-0 text-[10px]"
              />
              <span className="min-w-0 flex-1 truncate text-sm">{admin.name || admin.email}</span>
              <Button
                variant="outline"
                size="sm"
                className="h-7 shrink-0 gap-1.5 text-xs"
                onClick={() => setTarget(admin)}
              >
                <ArrowRightLeft className="size-3" />
                {t('managers.transferAction')}
              </Button>
            </div>
          ))}
        </div>
      )}

      {target && (
        <ConfirmDialog
          title={t('managers.transferConfirmTitle', { name: target.name || target.email })}
          confirmLabel={t('managers.transferAction')}
          onConfirm={async () => {
            await transfer.mutateAsync(target.userId);
            toast.success(t('managers.transferred', { name: target.name || target.email }));
            setTarget(null);
          }}
          onClose={() => setTarget(null)}
        >
          <div className="text-sm text-muted-foreground">
            {t('managers.transferConfirmDescription')}
          </div>
        </ConfirmDialog>
      )}
    </div>
  );
}
