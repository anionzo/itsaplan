import { request } from '@/lib/api/core/client';

// A public intake form of a project: the shape an admin edits, and the shape anyone
// with the link answers. `questions` and `issueMapping` are validated server-side.
export interface FormQuestion {
  id: string;
  type: 'text' | 'longtext' | 'select' | 'date';
  title: string;
  required: boolean;
  options?: string[];
}

export interface IssueMapping {
  priority?: string | null;
  labelIds?: number[];
  typeId?: number | null;
  fieldValues?: { fieldId: number; questionId: string }[];
}

export interface ProjectForm {
  id: number;
  projectId: number;
  slug: string;
  name: string;
  description: string;
  active: boolean;
  design: Record<string, unknown>;
  questions: FormQuestion[];
  issueMapping: IssueMapping;
  targetColumnId: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectFormInput {
  name: string;
  description?: string;
  active?: boolean;
  design?: Record<string, unknown>;
  questions?: FormQuestion[];
  issueMapping?: IssueMapping;
  targetColumnId?: number | null;
}

export interface PublicForm {
  slug: string;
  name: string;
  description: string;
  design: Record<string, unknown>;
  questions: FormQuestion[];
}

export const listForms = (projectKey: string) =>
  request<ProjectForm[]>(`/projects/${projectKey}/forms`);

export const createForm = (projectKey: string, input: ProjectFormInput) =>
  request<ProjectForm>(`/projects/${projectKey}/forms`, {
    method: 'POST',
    body: JSON.stringify(input),
  });

export const updateForm = (projectKey: string, formId: number, patch: Partial<ProjectFormInput>) =>
  request<ProjectForm>(`/projects/${projectKey}/forms/${formId}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });

export const deleteForm = (projectKey: string, formId: number) =>
  request<void>(`/projects/${projectKey}/forms/${formId}`, { method: 'DELETE' });

export const getPublicForm = (slug: string) => request<PublicForm>(`/p/forms/${slug}`);

export const submitPublicForm = (
  slug: string,
  body: { name: string; email: string; answers: Record<string, unknown> },
) =>
  request<{ issueIdentifier: string }>(`/p/forms/${slug}/submissions`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
