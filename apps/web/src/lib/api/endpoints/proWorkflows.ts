import { request } from '@/lib/api/core/client';

export interface WorkflowStep {
  id: number;
  workflowId: number;
  agentId: number | null;
  name: string;
  prompt: string;
  position: number;
  nextStepId: number | null;
  sendBackStepId: number | null;
}

export interface WorkflowStepInput {
  id?: number;
  agentId: number;
  name: string;
  prompt?: string;
  nextStepId?: number | null;
  sendBackStepId?: number | null;
}

export type WorkflowLayout = {
  trigger?: { x: number; y: number };
  nodes?: Record<string, { x: number; y: number }>;
};

export interface AgentWorkflow {
  id: number;
  projectId: number;
  name: string;
  enabled: boolean;
  layout: unknown;
  position: number;
  createdAt: string;
  updatedAt: string;
  steps: WorkflowStep[];
}

export interface WorkflowInput {
  name: string;
  enabled?: boolean;
  layout?: unknown;
  steps: WorkflowStepInput[];
}

export type WorkflowRunStatus = 'running' | 'done' | 'failed' | 'canceled';
export type WorkflowRunStepState = 'running' | 'done' | 'failed' | 'back';

export interface WorkflowRunSummary {
  id: number;
  workflowId: number;
  seq: number;
  status: WorkflowRunStatus;
  trigger: string;
  issueId: number | null;
  failReason: string | null;
  createdAt: string;
  finishedAt: string | null;
}

export interface WorkflowRunStep {
  id: number;
  stepId: number;
  stepName: string | null;
  agentId: number | null;
  agentRunId: number | null;
  round: number;
  state: WorkflowRunStepState;
  input: string;
  output: string | null;
  sendbackNotes: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
  cost: number | null;
  tookMs: number | null;
  startedAt: string;
}

export interface WorkflowRunDetail extends WorkflowRunSummary {
  steps: WorkflowRunStep[];
}

export const listProWorkflows = (projectKey: string) =>
  request<AgentWorkflow[]>(`/projects/${projectKey}/workflows`);

export const getProWorkflow = (projectKey: string, workflowId: number) =>
  request<AgentWorkflow>(`/projects/${projectKey}/workflows/${workflowId}`);

export const createProWorkflow = (projectKey: string, input: WorkflowInput) =>
  request<AgentWorkflow>(`/projects/${projectKey}/workflows`, {
    method: 'POST',
    body: JSON.stringify(input),
  });

export const updateProWorkflow = (
  projectKey: string,
  workflowId: number,
  patch: Partial<WorkflowInput>,
) =>
  request<AgentWorkflow>(`/projects/${projectKey}/workflows/${workflowId}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });

export const deleteProWorkflow = (projectKey: string, workflowId: number) =>
  request<void>(`/projects/${projectKey}/workflows/${workflowId}`, { method: 'DELETE' });

export const runProWorkflow = (projectKey: string, workflowId: number) =>
  request<{ runId: number }>(`/projects/${projectKey}/workflows/${workflowId}/run`, {
    method: 'POST',
    body: JSON.stringify({}),
  });

export const listProWorkflowRuns = (projectKey: string, workflowId: number) =>
  request<WorkflowRunSummary[]>(`/projects/${projectKey}/workflows/${workflowId}/runs`);

export const getProWorkflowRun = (runId: number) =>
  request<WorkflowRunDetail>(`/workflow-runs/${runId}`);
