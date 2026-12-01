'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Copy, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import type { WorkspaceSsoProvider } from '@/lib/api/endpoints/workspaces';
import {
  useWorkspaceSsoProvidersQuery,
  useRemoveWorkspaceSsoProvider,
} from '@/services/sso.service';
import { runtimeEnv } from '@/utils/runtimeEnv';
import SectionPageView from '@/components/common/page/SectionPageView';
import SettingsCard from '@/components/common/page/SettingsCard';
import SettingsSection from '@/components/common/page/SettingsSection';
import ListSkeleton from '@/components/common/skeleton/ListSkeleton';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import WorkspaceSsoProviderDialog from './WorkspaceSsoProviderDialog';

// The workspace's single sign-on connections, owner-only as the api holds. Each row
// shows what the workspace gave the IdP and the two halves of the configuration: the
// IdP's details at registration, and the service-provider URLs the IdP asks for here.
export default function WorkspaceSsoSection({ workspaceId }: { workspaceId: number }) {
  const t = useTranslations('forms.sso');
  const query = useWorkspaceSsoProvidersQuery(workspaceId);
  const [adding, setAdding] = useState(false);

  return (
    <SectionPageView title={t('title')} description={t('description')}>
      <SettingsSection
        title={t('providers')}
        description={t('providersHint')}
        action={<Button onClick={() => setAdding(true)}>{t('create')}</Button>}
      >
        <SettingsCard>
          {query.isLoading ? (
            <ListSkeleton rows={2} rowClassName="h-10" />
          ) : (
            <ul className="divide-y divide-border/50">
              {(query.data ?? []).map((provider) => (
                <ProviderRow
                  key={provider.providerId}
                  workspaceId={workspaceId}
                  provider={provider}
                />
              ))}
              {(query.data ?? []).length === 0 && (
                <li className="px-4 py-4 text-sm text-muted-foreground">{t('empty')}</li>
              )}
            </ul>
          )}
        </SettingsCard>
      </SettingsSection>
      <WorkspaceSsoProviderDialog
        workspaceId={workspaceId}
        open={adding}
        onOpenChange={setAdding}
      />
    </SectionPageView>
  );
}

function ProviderRow({
  workspaceId,
  provider,
}: {
  workspaceId: number;
  provider: WorkspaceSsoProvider;
}) {
  const t = useTranslations('forms.sso');
  const remove = useRemoveWorkspaceSsoProvider(workspaceId);
  const apiUrl = runtimeEnv().apiUrl.replace(/\/$/, '');
  const callbackUrl =
    provider.type === 'saml'
      ? `${apiUrl}/api/auth/sso/saml2/sp/acs/${provider.providerId}`
      : `${apiUrl}/api/auth/sso/callback/${provider.providerId}`;

  async function copyUrl() {
    await navigator.clipboard.writeText(callbackUrl);
    toast.success(t('copied'));
  }

  return (
    <li className="flex items-start justify-between gap-3 px-4 py-3">
      <div className="min-w-0 space-y-1">
        <div className="flex items-center gap-2">
          <span className="font-medium">{provider.domain}</span>
          <Badge variant="secondary">{provider.type === 'saml' ? 'SAML' : 'OIDC'}</Badge>
        </div>
        <p className="truncate text-xs text-muted-foreground" dir="ltr">
          {provider.issuer}
        </p>
        <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <span className="shrink-0">
            {provider.type === 'saml' ? t('acsUrl') : t('callbackUrl')}:
          </span>
          <code className="truncate" dir="ltr">
            {callbackUrl}
          </code>
          <button
            type="button"
            onClick={() => void copyUrl()}
            className="shrink-0 text-muted-foreground hover:text-foreground"
            aria-label={t('copy')}
          >
            <Copy className="h-3 w-3" />
          </button>
        </div>
      </div>
      <Button
        variant="ghost"
        size="icon"
        aria-label={t('delete')}
        onClick={() => remove.mutate(provider.providerId)}
      >
        <Trash2 className="h-4 w-4" />
      </Button>
    </li>
  );
}
