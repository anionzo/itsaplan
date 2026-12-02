'use client';

import { useTranslations } from 'next-intl';
import type { ProjectAgent } from '@/lib/api/endpoints/agents';
import type { ProjectDetail } from '@/lib/api/endpoints/projects';
import { useProWorkflowQuery } from '../services/workflows.service';
import WorkflowEditorBody from './WorkflowEditorBody';

// The workflow canvas screen: chain editing above, the live run dock below or to
// the right. The body is separate so its hooks can rely on a loaded workflow.
export default function WorkflowEditor({
  project,
  agents,
  workflowId,
  onBack,
}: {
  project: ProjectDetail;
  agents: ProjectAgent[];
  workflowId: number;
  onBack: () => void;
}) {
  const t = useTranslations('sections.workflows');
  const projectKey = project.project.ref;
  const workflowQuery = useProWorkflowQuery(projectKey, workflowId);

  if (workflowQuery.isLoading) return <div className="min-h-0 flex-1 bg-sidebar" />;
  if (!workflowQuery.data) {
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center text-sm text-muted-foreground">
        {t('workflowMissing')}
      </div>
    );
  }
  return (
    <WorkflowEditorBody
      project={project}
      agents={agents}
      workflow={workflowQuery.data}
      onBack={onBack}
    />
  );
}
