'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Copy } from 'lucide-react';
import { toast } from 'sonner';
import { useWorkspacePortalQuery, useUpdateWorkspacePortal } from '@/services/portal.service';
import SectionPageView from '@/components/common/page/SectionPageView';
import SettingsCard from '@/components/common/page/SettingsCard';
import SettingsSection from '@/components/common/page/SettingsSection';
import ListSkeleton from '@/components/common/skeleton/ListSkeleton';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';

// The workspace requests portal: the master switch, the display name, the public
// address and the project requests file into. Saving is explicit because enabling
// opens a public surface.
export default function WorkspacePortalSection({ workspaceId }: { workspaceId: number }) {
  const t = useTranslations('forms.portal');
  const query = useWorkspacePortalQuery(workspaceId);
  const update = useUpdateWorkspacePortal(workspaceId);
  const [enabled, setEnabled] = useState(false);
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [projectKey, setProjectKey] = useState('');

  useEffect(() => {
    if (!query.data) return;
    setEnabled(query.data.enabled);
    setName(query.data.name);
    setSlug(query.data.slug ?? '');
    setProjectKey(query.data.projectKey ?? '');
  }, [query.data]);

  async function save() {
    try {
      await update.mutateAsync({
        enabled,
        name: name.trim(),
        slug: slug.trim() || undefined,
        projectKey: projectKey.trim() || undefined,
      });
      toast.success(t('saved'));
    } catch {
      // The failure already surfaced through the global mutation error toast.
    }
  }

  const link = `${typeof window !== 'undefined' ? window.location.origin : ''}/p/portal/${slug || query.data?.slug || ''}`;

  return (
    <SectionPageView title={t('title')} description={t('description')}>
      <SettingsSection title={t('settings')} description={t('settingsHint')}>
        <SettingsCard className="space-y-4 p-4">
          {query.isLoading ? (
            <ListSkeleton rows={3} rowClassName="h-8" />
          ) : (
            <>
              <div className="flex items-center justify-between">
                <Label>{t('enabled')}</Label>
                <Switch checked={enabled} onCheckedChange={setEnabled} />
              </div>
              <div className="space-y-1.5">
                <Label>{t('name')}</Label>
                <Input
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder={t('namePlaceholder')}
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label>{t('slug')}</Label>
                  <Input
                    value={slug}
                    onChange={(event) => setSlug(event.target.value)}
                    dir="ltr"
                    placeholder="help"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>{t('projectKey')}</Label>
                  <Input
                    value={projectKey}
                    onChange={(event) => setProjectKey(event.target.value)}
                    dir="ltr"
                    placeholder="SUP"
                  />
                </div>
              </div>
              {query.data?.slug && (
                <div className="flex items-center gap-2 text-sm text-muted-foreground">
                  <code className="truncate" dir="ltr">
                    {link}
                  </code>
                  <button
                    type="button"
                    aria-label={t('copy')}
                    className="shrink-0 hover:text-foreground"
                    onClick={() => {
                      void navigator.clipboard.writeText(link);
                      toast.success(t('copied'));
                    }}
                  >
                    <Copy className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
              <div>
                <Button onClick={() => void save()} disabled={update.isPending}>
                  {t('save')}
                </Button>
              </div>
            </>
          )}
        </SettingsCard>
      </SettingsSection>
    </SectionPageView>
  );
}
