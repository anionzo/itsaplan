import { request } from '@/lib/api/core/client';
import type { ImportJob, StateCategory, UnmatchedUserPolicy } from './importExport';

// The Jira source of import jobs (mirrors apps/api src/pro/import-jira.ts). Cloud
// connects with host + email + apiToken, Data Center with baseUrl + pat; one input
// type serves both and the server refuses a half-filled pairing.

export interface JiraProjectOption {
  key: string;
  name: string;
}

export interface JiraStateOption {
  id: string;
  name: string;
  category: StateCategory;
}

export interface JiraCredentialInput {
  host?: string;
  email?: string;
  apiToken?: string;
  baseUrl?: string;
  pat?: string;
}

export interface CreateJiraImportJobInput extends JiraCredentialInput {
  source: 'jira';
  jiraProjectKey: string;
  epicsAsInitiatives?: boolean;
  memberMap?: Record<string, string>;
  unmatchedUserPolicy?: UnmatchedUserPolicy;
}

export const testJiraConnection = (projectKey: string, input: JiraCredentialInput) =>
  request<{ projects: JiraProjectOption[] }>(
    `/projects/${projectKey}/import-jobs/jira-test-connection`,
    { method: 'POST', body: JSON.stringify(input) },
  );

export const previewJiraStates = (
  projectKey: string,
  input: JiraCredentialInput & { jiraProjectKey: string },
) =>
  request<{ states: JiraStateOption[] }>(`/projects/${projectKey}/import-jobs/jira-preview`, {
    method: 'POST',
    body: JSON.stringify(input),
  });

export const createJiraImportJob = (projectKey: string, input: CreateJiraImportJobInput) =>
  request<ImportJob>(`/projects/${projectKey}/import-jobs/jira`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
