'use client';

import { useState } from 'react';
import { useShell } from '@/context/shellContext';
import { useDocumentTitle, titlePath } from '@/hooks/useDocumentTitle';
import { useSettingsSectionText } from '@/hooks/useSectionLabels';
import { useAgentDirectoryQuery } from '@/services/aiAgents.service';
import WorkflowEditor from './components/WorkflowEditor';
import WorkflowList from './components/WorkflowList';

// The real Workflows section mounted through the pro project-section seam. The
// list and the canvas share the project agents directory, so both resolve agent
// names with one request.
export default function WorkflowsSettingsSection() {
  const { project } = useShell();
  const text = useSettingsSectionText()('workflows');
  const agentsQuery = useAgentDirectoryQuery(project?.project ?? null);
  const [openWorkflowId, setOpenWorkflowId] = useState<number | null>(null);
  useDocumentTitle(titlePath(project?.project.name, text.label), 'section');

  if (!project) return null;
  const projectKey = project.project.ref;
  const agents = agentsQuery.data ?? [];

  if (openWorkflowId == null) {
    return (
      <WorkflowList projectKey={projectKey} agents={agents} onOpenWorkflow={setOpenWorkflowId} />
    );
  }
  return (
    <WorkflowEditor
      project={project}
      agents={agents}
      workflowId={openWorkflowId}
      onBack={() => setOpenWorkflowId(null)}
    />
  );
}
