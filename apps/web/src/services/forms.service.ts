import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  createForm,
  deleteForm,
  getPublicForm,
  listForms,
  updateForm,
  type ProjectFormInput,
} from '@/lib/api/endpoints/forms';

export function useFormsQuery(projectKey: string | null) {
  return useQuery({
    queryKey: ['forms', projectKey],
    queryFn: () => listForms(projectKey!),
    enabled: projectKey != null,
  });
}

export function useCreateForm(projectKey: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: ProjectFormInput) => createForm(projectKey, input),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['forms', projectKey] }),
  });
}

export function useUpdateForm(projectKey: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ formId, patch }: { formId: number; patch: Partial<ProjectFormInput> }) =>
      updateForm(projectKey, formId, patch),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['forms', projectKey] }),
  });
}

export function useDeleteForm(projectKey: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (formId: number) => deleteForm(projectKey, formId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['forms', projectKey] }),
  });
}

export function usePublicFormQuery(slug: string) {
  return useQuery({
    queryKey: ['public-form', slug],
    queryFn: () => getPublicForm(slug),
    retry: false,
  });
}
