'use client';

import { useTranslations } from 'next-intl';
import { useWorkspaceScimQuery } from '@/services/workspaces.service';
import SectionPageView from '@/components/common/page/SectionPageView';
import ListSkeleton from '@/components/common/skeleton/ListSkeleton';
import WorkspaceScimSettings from '@/features/teams/components/workspace/scim/WorkspaceScimSettings';

// The workspace's own SCIM provisioning, owner-only (the api holds the same rule).
// The components are the ones god mode uses for the instance's provider, driven with
// the workspace's id instead of null.
export default function WorkspaceScimSection({ workspaceId }: { workspaceId: number }) {
  const t = useTranslations('teams.workspace.scim');
  const settings = useWorkspaceScimQuery(workspaceId).data;

  return (
    <SectionPageView title={t('title')} description={t('description')}>
      {settings ? (
        <WorkspaceScimSettings workspaceId={workspaceId} settings={settings} />
      ) : (
        <ListSkeleton rows={5} rowClassName="h-12" />
      )}
    </SectionPageView>
  );
}
