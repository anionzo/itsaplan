import { request } from '@/lib/api/core/client';
import type { ImportJob, StateCategory, UnmatchedUserPolicy } from './importExport';

// The Asana source of import jobs (mirrors apps/api src/pro/import-asana.ts). Unlike
// the core sources, its routes are specific to Asana end to end: the generic
// POST /projects/:projectKey/import-jobs does not accept it.

export interface AsanaProjectOption {
  gid: string;
  name: string;
  archived: boolean;
}

export interface AsanaWorkspaceOption {
  gid: string;
  name: string;
  projects: AsanaProjectOption[];
}

export interface AsanaStateOption {
  id: string;
  name: string;
  category: StateCategory;
}

export type AsanaSectionsAs = 'labels' | 'initiatives';

export interface CreateAsanaImportJobInput {
  source: 'asana';
  pat: string;
  asanaProjectGid: string;
  sectionsAs: AsanaSectionsAs;
  unmatchedUserPolicy?: UnmatchedUserPolicy;
}

export const testAsanaConnection = (projectKey: string, input: { pat: string }) =>
  request<{ workspaces: AsanaWorkspaceOption[] }>(
    `/projects/${projectKey}/import-jobs/asana-test-connection`,
    { method: 'POST', body: JSON.stringify(input) },
  );

export const previewAsanaStates = (
  projectKey: string,
  input: { pat: string; projectGid: string },
) =>
  request<{ states: AsanaStateOption[] }>(`/projects/${projectKey}/import-jobs/asana-preview`, {
    method: 'POST',
    body: JSON.stringify(input),
  });

export const createAsanaImportJob = (projectKey: string, input: CreateAsanaImportJobInput) =>
  request<ImportJob>(`/projects/${projectKey}/import-jobs/asana`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
