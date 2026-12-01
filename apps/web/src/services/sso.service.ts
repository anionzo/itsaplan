import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  listWorkspaceSsoProviders,
  addWorkspaceSsoProvider,
  removeWorkspaceSsoProvider,
  type WorkspaceSsoProviderInput,
} from '@/lib/api/endpoints/workspaces';

export function useWorkspaceSsoProvidersQuery(workspaceId: number) {
  return useQuery({
    queryKey: ['workspace-sso-providers', workspaceId],
    queryFn: () => listWorkspaceSsoProviders(workspaceId),
  });
}

export function useAddWorkspaceSsoProvider(workspaceId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: WorkspaceSsoProviderInput) => addWorkspaceSsoProvider(workspaceId, input),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: ['workspace-sso-providers', workspaceId] }),
  });
}

export function useRemoveWorkspaceSsoProvider(workspaceId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (providerId: string) => removeWorkspaceSsoProvider(workspaceId, providerId),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: ['workspace-sso-providers', workspaceId] }),
  });
}
