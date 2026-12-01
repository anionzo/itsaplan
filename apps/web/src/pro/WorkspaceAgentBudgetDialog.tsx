'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import type { WorkspaceAgentBudget } from '@/lib/api/endpoints/workspaces';
import {
  useCreateWorkspaceAgentBudget,
  useUpdateWorkspaceAgentBudget,
  useWorkspaceManagerCandidatesQuery,
  useWorkspaceProjectOptionsQuery,
} from '@/services/workspaces.service';
import { useTeamsQuery } from '@/services/teams.service';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

// The create/edit dialog of a budget. The scope never changes once set: editing edits
// the cap and the period. Team, project and person budgets name their target, picked
// from the workspace's own lists.
export default function WorkspaceAgentBudgetDialog({
  workspaceId,
  budget,
  open,
  onOpenChange,
}: {
  workspaceId: number;
  budget: WorkspaceAgentBudget | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations('teams.workspace.agentBudgets');
  const create = useCreateWorkspaceAgentBudget(workspaceId);
  const update = useUpdateWorkspaceAgentBudget(workspaceId);
  const teams = (useTeamsQuery().data ?? []).filter((team) => team.workspaceId === workspaceId);
  const projects = useWorkspaceProjectOptionsQuery(workspaceId).data ?? [];
  const people = useWorkspaceManagerCandidatesQuery(workspaceId, '').data ?? [];

  const [scopeType, setScopeType] = useState<WorkspaceAgentBudget['scopeType']>('workspace');
  const [scopeId, setScopeId] = useState('');
  const [period, setPeriod] = useState<WorkspaceAgentBudget['period']>('month');
  const [capUsd, setCapUsd] = useState('10');

  useEffect(() => {
    if (!open) return;
    setScopeType(budget?.scopeType ?? 'workspace');
    setScopeId(budget?.scopeId ?? '');
    setPeriod(budget?.period ?? 'month');
    setCapUsd(budget ? String(budget.capUsd) : '10');
  }, [open, budget]);

  const needsTarget = scopeType !== 'workspace';
  const cap = Number(capUsd);
  const valid =
    capUsd.trim() !== '' && Number.isFinite(cap) && cap >= 0 && (!needsTarget || scopeId);

  async function submit() {
    try {
      if (budget) {
        await update.mutateAsync({ budgetId: budget.id, capUsd: cap, period });
        toast.success(t('updated'));
      } else {
        await create.mutateAsync({
          scopeType,
          ...(needsTarget ? { scopeId } : {}),
          period,
          capUsd: cap,
        });
        toast.success(t('created'));
      }
      onOpenChange(false);
    } catch {
      // The failure already surfaced through the global mutation error toast.
    }
  }

  const targets: { id: string; name: string }[] =
    scopeType === 'team'
      ? teams.map((team) => ({ id: String(team.id), name: team.name }))
      : scopeType === 'project'
        ? projects.map((project) => ({ id: String(project.id), name: project.name }))
        : scopeType === 'person'
          ? people.map((person) => ({ id: person.userId, name: person.name }))
          : [];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{budget ? t('editTitle') : t('createTitle')}</DialogTitle>
        </DialogHeader>
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (valid) void submit();
          }}
        >
          {!budget && (
            <div className="flex flex-col gap-1.5">
              <Label>{t('scope')}</Label>
              <Select
                value={scopeType}
                onValueChange={(value) => {
                  setScopeType(value as WorkspaceAgentBudget['scopeType']);
                  setScopeId('');
                }}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {(['workspace', 'team', 'project', 'person'] as const).map((scope) => (
                    <SelectItem key={scope} value={scope}>
                      {t(`scopes.${scope}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          {!budget && needsTarget && (
            <div className="flex flex-col gap-1.5">
              <Label>{t(`scopes.${scopeType}`)}</Label>
              <Select value={scopeId} onValueChange={setScopeId}>
                <SelectTrigger>
                  <SelectValue placeholder={t('pickTarget')} />
                </SelectTrigger>
                <SelectContent>
                  {targets.map((target) => (
                    <SelectItem key={target.id} value={target.id}>
                      {target.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          <div className="flex flex-col gap-1.5">
            <Label>{t('cap')}</Label>
            <Input
              type="number"
              min={0}
              step="0.01"
              value={capUsd}
              onChange={(event) => setCapUsd(event.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label>{t('period')}</Label>
            <Select
              value={period}
              onValueChange={(value) => setPeriod(value as WorkspaceAgentBudget['period'])}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(['day', 'week', 'month'] as const).map((option) => (
                  <SelectItem key={option} value={option}>
                    {t(`periods.${option}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <DialogFooter>
            <Button type="submit" disabled={!valid || create.isPending || update.isPending}>
              {budget ? t('save') : t('create')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
