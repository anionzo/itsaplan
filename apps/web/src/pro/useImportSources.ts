'use client';

import type { ImportSourceEntry } from '@/features/settings/types/importSource';
import SettingsImportExportJiraPreview from '@/features/settings/components/import-export/SettingsImportExportJiraPreview';
import SettingsImportExportAsana from './SettingsImportExportAsana';
import SettingsImportExportAsanaLogo from './SettingsImportExportAsanaLogo';

// This build's import sources: the core's plus a working Asana tab. The locked Jira
// tab stays until that source is built.
export default function useImportSources(core: ImportSourceEntry[]): ImportSourceEntry[] {
  return [
    ...core,
    { kind: 'locked', key: 'jira', label: 'Jira', Component: SettingsImportExportJiraPreview },
    {
      kind: 'source',
      key: 'asana',
      label: 'Asana',
      Logo: SettingsImportExportAsanaLogo,
      Component: SettingsImportExportAsana,
    },
  ];
}
