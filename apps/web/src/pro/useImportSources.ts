'use client';

import type { ImportSourceEntry } from '@/features/settings/types/importSource';
import SettingsImportExportAsana from './SettingsImportExportAsana';
import SettingsImportExportAsanaLogo from './SettingsImportExportAsanaLogo';
import SettingsImportExportJira from './SettingsImportExportJira';
import SettingsImportExportJiraLogo from './SettingsImportExportJiraLogo';

// This build's import sources: the core's plus working Jira and Asana tabs.
export default function useImportSources(core: ImportSourceEntry[]): ImportSourceEntry[] {
  return [
    ...core,
    {
      kind: 'source',
      key: 'jira',
      label: 'Jira',
      Logo: SettingsImportExportJiraLogo,
      Component: SettingsImportExportJira,
    },
    {
      kind: 'source',
      key: 'asana',
      label: 'Asana',
      Logo: SettingsImportExportAsanaLogo,
      Component: SettingsImportExportAsana,
    },
  ];
}
