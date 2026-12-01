'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { BadgeCheck, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import type { WorkspaceEmailDomain } from '@/lib/api/endpoints/workspaces';
import {
  useWorkspaceEmailDomainsQuery,
  useAddWorkspaceEmailDomain,
  useRemoveWorkspaceEmailDomain,
  useVerifyWorkspaceEmailDomain,
} from '@/services/workspaces.service';
import SectionPageView from '@/components/common/page/SectionPageView';
import SettingsCard from '@/components/common/page/SettingsCard';
import ListSkeleton from '@/components/common/skeleton/ListSkeleton';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';

// The workspace's email domains, owner-only (the api holds the same rule). A non-empty
// list restricts invites and SCIM provisioning to it; verification proves control of
// the domain through a DNS TXT record, which workspace single sign-on requires later.
export default function WorkspaceEmailDomainsSection({ workspaceId }: { workspaceId: number }) {
  const t = useTranslations('teams.workspace.emailDomains');
  const query = useWorkspaceEmailDomainsQuery(workspaceId);
  const add = useAddWorkspaceEmailDomain(workspaceId);
  const [domain, setDomain] = useState('');

  async function submit() {
    const value = domain.trim();
    if (!value) return;
    try {
      await add.mutateAsync(value);
      toast.success(t('added', { domain: value }));
      setDomain('');
    } catch {
      // The failure already surfaced through the global mutation error toast.
    }
  }

  return (
    <SectionPageView title={t('title')} description={t('description')}>
      <SettingsCard>
        <form
          className="flex gap-2 p-4"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <Input
            value={domain}
            onChange={(event) => setDomain(event.target.value)}
            placeholder="example.com"
            className="max-w-xs"
            aria-label={t('addLabel')}
          />
          <Button type="submit" disabled={add.isPending || domain.trim().length === 0}>
            {t('add')}
          </Button>
        </form>
        {query.isLoading ? (
          <ListSkeleton rows={2} rowClassName="h-10" />
        ) : (
          <ul className="divide-y divide-border/50">
            {(query.data ?? []).map((row) => (
              <DomainRow key={row.id} workspaceId={workspaceId} row={row} />
            ))}
            {(query.data ?? []).length === 0 && (
              <li className="px-4 pb-4 text-sm text-muted-foreground">{t('empty')}</li>
            )}
          </ul>
        )}
      </SettingsCard>
    </SectionPageView>
  );
}

function DomainRow({ workspaceId, row }: { workspaceId: number; row: WorkspaceEmailDomain }) {
  const t = useTranslations('teams.workspace.emailDomains');
  const remove = useRemoveWorkspaceEmailDomain(workspaceId);
  const verify = useVerifyWorkspaceEmailDomain(workspaceId);

  return (
    <li className="px-4 py-3">
      <div className="flex items-center gap-3">
        <span className="font-medium" dir="ltr">
          {row.domain}
        </span>
        {row.verified && (
          <Badge variant="secondary" className="gap-1">
            <BadgeCheck className="size-3.5" />
            {t('verified')}
          </Badge>
        )}
        <div className="ms-auto flex items-center gap-1">
          {!row.verified && (
            <Button
              size="sm"
              variant="outline"
              disabled={verify.isPending}
              onClick={async () => {
                try {
                  await verify.mutateAsync(row.id);
                  toast.success(t('verifySuccess', { domain: row.domain }));
                } catch {
                  // The failure already surfaced through the global mutation error toast.
                }
              }}
            >
              {t('verify')}
            </Button>
          )}
          <Button
            size="icon"
            variant="ghost"
            title={t('remove')}
            disabled={remove.isPending}
            onClick={async () => {
              try {
                await remove.mutateAsync(row.id);
                toast.success(t('removed', { domain: row.domain }));
              } catch {
                // The failure already surfaced through the global mutation error toast.
              }
            }}
          >
            <Trash2 className="size-4" />
          </Button>
        </div>
      </div>
      {!row.verified && (
        <p className="mt-1 text-sm text-muted-foreground" dir="ltr">
          {t('verifyInstructions', { domain: row.domain, token: row.verificationToken })}
        </p>
      )}
    </li>
  );
}
