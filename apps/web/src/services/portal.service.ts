import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  getWorkspacePortal,
  updateWorkspacePortal,
  type WorkspacePortalConfig,
} from '@/lib/api/endpoints/workspaces';

export function useWorkspacePortalQuery(workspaceId: number) {
  return useQuery({
    queryKey: ['workspace-portal', workspaceId],
    queryFn: () => getWorkspacePortal(workspaceId),
  });
}

export function useUpdateWorkspacePortal(workspaceId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: Partial<WorkspacePortalConfig>) =>
      updateWorkspacePortal(workspaceId, input),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['workspace-portal', workspaceId] }),
  });
}
