import { useState } from 'react';
import { useTranslations } from 'next-intl';
import type { ProjectDetail } from '@/lib/api/endpoints/projects';
import type { JiraCredentialInput } from '@/lib/api/endpoints/proImportJira';
import SettingsCard from '@/components/common/page/SettingsCard';
import SettingsSection from '@/components/common/page/SettingsSection';
import { useImportSteps } from '@/features/settings/hooks/useImportSteps';
import SettingsImportExportStep from '@/features/settings/components/import-export/SettingsImportExportStep';
import SettingsImportExportJiraConnectForm from './SettingsImportExportJiraConnectForm';
import SettingsImportExportJiraScopePicker from './SettingsImportExportJiraScopePicker';
import SettingsImportExportJiraReview from './SettingsImportExportJiraReview';

export interface JiraConnection {
  credentials: JiraCredentialInput;
  projects: { key: string; name: string }[];
}

const STEPS = ['connect', 'scope', 'review'] as const;

// The Jira source on the Import tab, one step at a time: check a Cloud or Data Center
// credential, pick one of the projects it can see and what its epics import as, review
// the state mapping and start the job.
export default function SettingsImportExportJira({ project }: { project: ProjectDetail }) {
  const t = useTranslations('settings.importExport');
  const projectKey = project.project.ref;
  const [connection, setConnection] = useState<JiraConnection | null>(null);
  const [jiraProjectKey, setJiraProjectKey] = useState<string | null>(null);
  const [epicsAsInitiatives, setEpicsAsInitiatives] = useState(true);
  const { open, step } = useImportSteps(STEPS);

  function onTested(next: JiraConnection) {
    setConnection(next);
    setJiraProjectKey(null);
    open('scope');
  }

  // The project is cleared on the way back: a select does not report picking it again.
  function pickAgain() {
    setJiraProjectKey(null);
    open('scope');
  }

  const projectName = connection?.projects.find((p) => p.key === jiraProjectKey)?.name;

  return (
    <SettingsSection title={t('title', { source: 'Jira' })} description={t('jira.connectHint')}>
      <SettingsCard className="p-6">
        <ol>
          <SettingsImportExportStep
            {...step('connect')}
            title={t('stepConnect', { source: 'Jira' })}
          >
            <SettingsImportExportJiraConnectForm
              projectKey={projectKey}
              initial={connection}
              onTested={onTested}
            />
          </SettingsImportExportStep>

          <SettingsImportExportStep
            {...step('scope')}
            onChange={pickAgain}
            title={t('jira.stepScope')}
            summary={
              jiraProjectKey && projectName
                ? `${jiraProjectKey} — ${projectName} · ${epicsAsInitiatives ? t('jira.epicsAsInitiatives') : t('jira.epicsAsIssues')}`
                : undefined
            }
          >
            {connection && (
              <SettingsImportExportJiraScopePicker
                projects={connection.projects}
                jiraProjectKey={jiraProjectKey}
                epicsAsInitiatives={epicsAsInitiatives}
                onProjectChange={(key) => {
                  setJiraProjectKey(key);
                  open('review');
                }}
                onEpicsAsChange={setEpicsAsInitiatives}
              />
            )}
          </SettingsImportExportStep>

          <SettingsImportExportStep {...step('review')} title={t('stepReview')}>
            {connection && jiraProjectKey && (
              <SettingsImportExportJiraReview
                key={jiraProjectKey}
                projectKey={projectKey}
                credentials={connection.credentials}
                jiraProjectKey={jiraProjectKey}
                epicsAsInitiatives={epicsAsInitiatives}
                onImported={pickAgain}
              />
            )}
          </SettingsImportExportStep>
        </ol>
      </SettingsCard>
    </SettingsSection>
  );
}
