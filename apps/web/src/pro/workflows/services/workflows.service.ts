import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import {
  createProWorkflow,
  deleteProWorkflow,
  getProWorkflow,
  getProWorkflowRun,
  listProWorkflowRuns,
  listProWorkflows,
  runProWorkflow,
  updateProWorkflow,
  type WorkflowInput,
} from '@/lib/api/endpoints/proWorkflows';
import { useLiveRefresh } from '@/hooks/useLiveRefresh';
import { revScope } from '@/utils/revScopes';

export const workflowKeys = {
  list: (projectKey: string) => ['proWorkflows', projectKey] as const,
  detail: (projectKey: string, workflowId: number) =>
    ['proWorkflows', projectKey, workflowId] as const,
  runs: (projectKey: string, workflowId: number) =>
    ['proWorkflows', projectKey, workflowId, 'runs'] as const,
  run: (runId: number) => ['proWorkflowRun', runId] as const,
};

export function useProWorkflowsQuery(projectKey: string | null) {
  return useQuery({
    queryKey: workflowKeys.list(projectKey ?? ''),
    queryFn: () => listProWorkflows(projectKey!),
    enabled: projectKey != null,
  });
}

export function useProWorkflowQuery(projectKey: string, workflowId: number | null) {
  return useQuery({
    queryKey: workflowKeys.detail(projectKey, workflowId ?? 0),
    queryFn: () => getProWorkflow(projectKey, workflowId!),
    enabled: workflowId != null,
  });
}

export function useProWorkflowRunsQuery(projectKey: string, workflowId: number | null) {
  return useQuery({
    queryKey: workflowKeys.runs(projectKey, workflowId ?? 0),
    queryFn: () => listProWorkflowRuns(projectKey, workflowId!),
    enabled: workflowId != null,
  });
}

export function useProWorkflowRunQuery(runId: number | null) {
  return useQuery({
    queryKey: workflowKeys.run(runId ?? 0),
    queryFn: () => getProWorkflowRun(runId!),
    enabled: runId != null,
  });
}

// The dock's live wiring: the API moves one revision scope for every workflow and
// run-table write of the project, and the open run's list/detail follow it.
export function useProWorkflowLiveRefresh(
  projectId: number | null,
  projectKey: string,
  workflowId: number | null,
  runId: number | null,
) {
  useLiveRefresh({
    scope: projectId == null ? null : revScope.agentWorkflows(projectId),
    targets: [workflowKeys.runs(projectKey, workflowId ?? 0), workflowKeys.run(runId ?? 0)],
    enabled: workflowId != null,
  });
}

function useInvalidateWorkflows(projectKey: string) {
  const qc = useQueryClient();
  return (workflowId?: number) => {
    void qc.invalidateQueries({ queryKey: workflowKeys.list(projectKey) });
    if (workflowId != null) {
      void qc.invalidateQueries({ queryKey: workflowKeys.detail(projectKey, workflowId) });
      void qc.invalidateQueries({ queryKey: workflowKeys.runs(projectKey, workflowId) });
    }
  };
}

export function useCreateProWorkflow(projectKey: string) {
  const t = useTranslations('sections.workflows');
  const invalidate = useInvalidateWorkflows(projectKey);
  return useMutation({
    mutationFn: (input: WorkflowInput) => createProWorkflow(projectKey, input),
    onSuccess: (workflow) => {
      toast.success(t('created'));
      invalidate(workflow.id);
    },
  });
}

export function useUpdateProWorkflow(projectKey: string) {
  const invalidate = useInvalidateWorkflows(projectKey);
  return useMutation({
    mutationFn: ({ workflowId, patch }: { workflowId: number; patch: Partial<WorkflowInput> }) =>
      updateProWorkflow(projectKey, workflowId, patch),
    onSuccess: (workflow) => invalidate(workflow.id),
  });
}

export function useDeleteProWorkflow(projectKey: string) {
  const t = useTranslations('sections.workflows');
  const invalidate = useInvalidateWorkflows(projectKey);
  return useMutation({
    mutationFn: (workflowId: number) => deleteProWorkflow(projectKey, workflowId),
    onSuccess: () => {
      toast.success(t('deleted'));
      invalidate();
    },
  });
}

export function useRunProWorkflow(projectKey: string) {
  const t = useTranslations('sections.workflows');
  const invalidate = useInvalidateWorkflows(projectKey);
  return useMutation({
    mutationFn: (workflowId: number) => runProWorkflow(projectKey, workflowId),
    onSuccess: (_run, workflowId) => {
      toast.success(t('runStarted'));
      invalidate(workflowId);
    },
  });
}
