'use client';

import { useState } from 'react';
import { Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { ProjectAgent } from '@/lib/api/endpoints/agents';
import type { AgentWorkflow } from '@/lib/api/endpoints/proWorkflows';
import ConfirmDialog from '@/components/common/overlay/ConfirmDialog';
import { EmptyState } from '@/components/common/page/EmptyState';
import PageHeader from '@/components/common/page/PageHeader';
import SettingsCard from '@/components/common/page/SettingsCard';
import ListSkeleton from '@/components/common/skeleton/ListSkeleton';
import { Button } from '@/components/ui/button';
import { usePermissions } from '@/hooks/usePermissions';
import { useSettingsSectionText } from '@/hooks/useSectionLabels';
import { useDeleteProWorkflow, useProWorkflowsQuery } from '../services/workflows.service';
import WorkflowCreateDialog from './WorkflowCreateDialog';
import WorkflowListRow from './WorkflowListRow';

// The workflows entry screen: the project's workflows, with creation opening
// straight into the canvas once the first chain exists.
export default function WorkflowList({
  projectKey,
  agents,
  onOpenWorkflow,
}: {
  projectKey: string;
  agents: ProjectAgent[];
  onOpenWorkflow: (workflowId: number) => void;
}) {
  const text = useSettingsSectionText()('workflows');
  const t = useTranslations('sections.workflows');
  const { can } = usePermissions();
  const query = useProWorkflowsQuery(projectKey);
  const remove = useDeleteProWorkflow(projectKey);
  const [createOpen, setCreateOpen] = useState(false);
  const [deleting, setDeleting] = useState<AgentWorkflow | null>(null);
  const canCreate = can('agent_schedules', 'create') && agents.length > 0;
  const canDelete = can('agent_schedules', 'delete');

  return (
    <div className="mx-auto w-full max-w-[1200px] px-4 pt-5 pb-6 sm:px-6 lg:px-8">
      <PageHeader
        title={text.label}
        description={text.description}
        className="mb-5"
        actions={
          canCreate ? (
            <Button size="sm" onClick={() => setCreateOpen(true)}>
              <Plus className="size-4" />
              {t('create')}
            </Button>
          ) : undefined
        }
      />
      {query.isLoading ? (
        <SettingsCard className="p-4">
          <ListSkeleton rows={3} rowClassName="h-12" />
        </SettingsCard>
      ) : (query.data ?? []).length === 0 ? (
        <SettingsCard className="p-6">
          <EmptyState
            title={t('emptyTitle')}
            description={agents.length === 0 ? t('noAgents') : t('emptyDescription')}
          >
            {canCreate && (
              <Button size="sm" onClick={() => setCreateOpen(true)}>
                <Plus className="size-4" />
                {t('create')}
              </Button>
            )}
          </EmptyState>
        </SettingsCard>
      ) : (
        <SettingsCard>
          <ul className="divide-y divide-border/50">
            {(query.data ?? []).map((workflow) => (
              <WorkflowListRow
                key={workflow.id}
                workflow={workflow}
                canDelete={canDelete}
                onOpen={() => onOpenWorkflow(workflow.id)}
                onDelete={() => setDeleting(workflow)}
              />
            ))}
          </ul>
        </SettingsCard>
      )}
      <WorkflowCreateDialog
        projectKey={projectKey}
        agents={agents}
        open={createOpen}
        onOpenChange={setCreateOpen}
        onCreated={onOpenWorkflow}
      />
      {deleting && (
        <ConfirmDialog
          title={t('deleteTitle', { name: deleting.name })}
          confirmLabel={t('delete')}
          onConfirm={async () => {
            await remove.mutateAsync(deleting.id);
            setDeleting(null);
          }}
          onClose={() => setDeleting(null)}
        >
          <p className="text-sm text-muted-foreground">{t('deleteConfirm')}</p>
        </ConfirmDialog>
      )}
    </div>
  );
}
