'use client';

import { ClipboardList, Network, TerminalSquare, Workflow } from 'lucide-react';
import type { ProjectDetail } from '@/lib/api/endpoints/projects';
import { usePermissions } from '@/hooks/usePermissions';
import type { SettingsSection } from '@/utils/settingsSections';
import FormsSettingsSection from './forms/FormsSettingsSection';
import ProjectSlpConsoleSection from './slp/ProjectSlpConsoleSection';
import ProjectSlpSection from './slp/ProjectSlpSection';
import WorkflowsSettingsSection from './workflows/WorkflowsSettingsSection';

// CE's project settings sections with the fork's real sections in place of the
// previews — same positions and gates.
export default function useProjectSettingsSections(
  project: ProjectDetail | null,
  core: SettingsSection[],
): SettingsSection[] {
  const { isAdmin } = usePermissions(project);
  let sections = insertAfter(core, 'schedules', {
    slug: 'workflows',
    icon: Workflow,
    resource: 'agent_schedules',
    group: 'ai-team',
    Component: WorkflowsSettingsSection,
  });
  sections = insertAfter(sections, 'workflows', {
    slug: 'slp',
    icon: Network,
    resource: 'slp_registry',
    group: 'ai-team',
    Component: ProjectSlpSection,
  });
  sections = insertAfter(sections, 'slp', {
    slug: 'console',
    icon: TerminalSquare,
    resource: 'slp_registry',
    group: 'ai-team',
    Component: ProjectSlpConsoleSection,
  });
  if (!isAdmin) return sections;
  return insertAfter(sections, 'webhooks', {
    slug: 'forms',
    icon: ClipboardList,
    resource: 'work_items',
    group: 'automation',
    Component: FormsSettingsSection,
  });
}

function insertAfter(sections: SettingsSection[], slug: string, section: SettingsSection) {
  const at = sections.findIndex((one) => one.slug === slug) + 1;
  return [...sections.slice(0, at), section, ...sections.slice(at)];
}
