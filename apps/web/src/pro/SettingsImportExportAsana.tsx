import { useState } from 'react';
import { useTranslations } from 'next-intl';
import type { ProjectDetail } from '@/lib/api/endpoints/projects';
import type { AsanaSectionsAs, AsanaWorkspaceOption } from '@/lib/api/endpoints/proImportAsana';
import SettingsCard from '@/components/common/page/SettingsCard';
import SettingsSection from '@/components/common/page/SettingsSection';
import { useImportSteps } from '@/features/settings/hooks/useImportSteps';
import SettingsImportExportStep from '@/features/settings/components/import-export/SettingsImportExportStep';
import SettingsImportExportAsanaConnectForm from './SettingsImportExportAsanaConnectForm';
import SettingsImportExportAsanaScopePicker from './SettingsImportExportAsanaScopePicker';
import SettingsImportExportAsanaReview from './SettingsImportExportAsanaReview';

export interface AsanaConnection {
  pat: string;
  workspaces: AsanaWorkspaceOption[];
}

const STEPS = ['connect', 'scope', 'review'] as const;

// The Asana source on the Import tab, one step at a time: check a personal access
// token, pick a workspace's project and what its sections import as, review the state
// mapping and start the job.
export default function SettingsImportExportAsana({ project }: { project: ProjectDetail }) {
  const t = useTranslations('settings.importExport');
  const projectKey = project.project.ref;
  const [connection, setConnection] = useState<AsanaConnection | null>(null);
  const [workspace, setWorkspace] = useState<AsanaWorkspaceOption | null>(null);
  const [projectGid, setProjectGid] = useState<string | null>(null);
  const [sectionsAs, setSectionsAs] = useState<AsanaSectionsAs>('labels');
  const { open, step } = useImportSteps(STEPS);

  function onTested(next: AsanaConnection) {
    setConnection(next);
    setWorkspace(null);
    setProjectGid(null);
    open('scope');
  }

  function onWorkspaceChange(next: AsanaWorkspaceOption | null) {
    setWorkspace(next);
    setProjectGid(null);
  }

  // The project is cleared on the way back: a select does not report picking it again.
  function pickAgain() {
    setProjectGid(null);
    open('scope');
  }

  const projectName = workspace?.projects.find((p) => p.gid === projectGid)?.name;

  return (
    <SettingsSection title={t('title', { source: 'Asana' })} description={t('asana.connectHint')}>
      <SettingsCard className="p-6">
        <ol>
          <SettingsImportExportStep
            {...step('connect')}
            title={t('stepConnect', { source: 'Asana' })}
          >
            <SettingsImportExportAsanaConnectForm
              projectKey={projectKey}
              initial={connection}
              onTested={onTested}
            />
          </SettingsImportExportStep>

          <SettingsImportExportStep
            {...step('scope')}
            onChange={pickAgain}
            title={t('asana.stepScope')}
            summary={
              workspace && projectName
                ? `${workspace.name} · ${projectName} · ${sectionsAs === 'labels' ? t('asana.sectionsAsLabels') : t('asana.sectionsAsInitiatives')}`
                : undefined
            }
          >
            {connection && (
              <SettingsImportExportAsanaScopePicker
                workspaces={connection.workspaces}
                workspace={workspace}
                projectGid={projectGid}
                sectionsAs={sectionsAs}
                onWorkspaceChange={onWorkspaceChange}
                onProjectChange={(gid) => {
                  setProjectGid(gid);
                  open('review');
                }}
                onSectionsAsChange={setSectionsAs}
              />
            )}
          </SettingsImportExportStep>

          <SettingsImportExportStep {...step('review')} title={t('stepReview')}>
            {connection && projectGid && (
              <SettingsImportExportAsanaReview
                key={projectGid}
                projectKey={projectKey}
                pat={connection.pat}
                projectGid={projectGid}
                sectionsAs={sectionsAs}
                onImported={pickAgain}
              />
            )}
          </SettingsImportExportStep>
        </ol>
      </SettingsCard>
    </SettingsSection>
  );
}
