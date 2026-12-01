'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import type { WorkspaceAgentBudget } from '@/lib/api/endpoints/workspaces';
import {
  useWorkspaceAgentBudgetsQuery,
  useDeleteWorkspaceAgentBudget,
  useWorkspacesQuery,
} from '@/services/workspaces.service';
import WorkspaceAgentBudgetDialog from './WorkspaceAgentBudgetDialog';
import SectionPageView from '@/components/common/page/SectionPageView';
import SettingsCard from '@/components/common/page/SettingsCard';
import ListSkeleton from '@/components/common/skeleton/ListSkeleton';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';

// The workspace's agent budgets, owner-written: each caps what internal agents may
// spend in dollars per UTC day, week or month over the workspace, one team, one
// project or one person. An external agent writes no traces, so budgets cover
// internal agents only.
export default function WorkspaceAgentBudgetsSection({ workspaceId }: { workspaceId: number }) {
  const t = useTranslations('teams.workspace.agentBudgets');
  const query = useWorkspaceAgentBudgetsQuery(workspaceId);
  const role = (useWorkspacesQuery().data ?? []).find((w) => w.id === workspaceId)?.role;
  const isOwner = role === 'owner';
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<WorkspaceAgentBudget | null>(null);

  return (
    <SectionPageView title={t('title')} description={t('description')}>
      <SettingsCard>
        {isOwner && (
          <div className="flex justify-end p-4 pb-0">
            <Button
              size="sm"
              onClick={() => {
                setEditing(null);
                setDialogOpen(true);
              }}
            >
              <Plus className="size-4" />
              {t('create')}
            </Button>
          </div>
        )}
        {query.isLoading ? (
          <ListSkeleton rows={2} rowClassName="h-12" />
        ) : (
          <ul className="divide-y divide-border/50">
            {(query.data ?? []).map((budget) => (
              <BudgetRow
                key={budget.id}
                workspaceId={workspaceId}
                budget={budget}
                canWrite={isOwner}
                onEdit={() => {
                  setEditing(budget);
                  setDialogOpen(true);
                }}
              />
            ))}
            {(query.data ?? []).length === 0 && (
              <li className="px-4 py-6 text-sm text-muted-foreground">{t('empty')}</li>
            )}
          </ul>
        )}
      </SettingsCard>
      <WorkspaceAgentBudgetDialog
        workspaceId={workspaceId}
        budget={editing}
        open={dialogOpen}
        onOpenChange={setDialogOpen}
      />
    </SectionPageView>
  );
}

function BudgetRow({
  workspaceId,
  budget,
  canWrite,
  onEdit,
}: {
  workspaceId: number;
  budget: WorkspaceAgentBudget;
  canWrite: boolean;
  onEdit: () => void;
}) {
  const t = useTranslations('teams.workspace.agentBudgets');
  const remove = useDeleteWorkspaceAgentBudget(workspaceId);
  const percent =
    budget.capUsd > 0
      ? Math.min(100, (budget.spentUsd / budget.capUsd) * 100)
      : budget.spentUsd > 0
        ? 100
        : 0;
  const scopeLabel =
    budget.scopeType === 'workspace'
      ? t('scopes.workspace')
      : (budget.scopeName ?? `${t(`scopes.${budget.scopeType}`)} #${budget.scopeId}`);

  return (
    <li className="flex items-center gap-4 px-4 py-3">
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          <span className="truncate text-sm font-medium">{scopeLabel}</span>
          <span className="text-xs text-muted-foreground">{t(`periods.${budget.period}`)}</span>
        </div>
        <div className="mt-1.5 flex items-center gap-2">
          <Progress value={percent} className="h-1.5 max-w-48" />
          <span className="text-xs text-muted-foreground" dir="ltr">
            ${budget.spentUsd.toFixed(2)} / ${budget.capUsd.toFixed(2)}
          </span>
        </div>
      </div>
      {canWrite && (
        <>
          <Button variant="ghost" size="icon" onClick={onEdit} aria-label={t('editTitle')}>
            <Pencil className="size-4" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            disabled={remove.isPending}
            onClick={() => remove.mutate(budget.id)}
            aria-label={t('remove')}
          >
            <Trash2 className="size-4" />
          </Button>
        </>
      )}
    </li>
  );
}
