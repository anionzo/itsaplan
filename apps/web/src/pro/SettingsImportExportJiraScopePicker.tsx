import { useTranslations } from 'next-intl';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

// The projects the tested credential can see, one to import, and what its epics
// import as. This component only picks; the parent shows the review for the picked
// project.
export default function SettingsImportExportJiraScopePicker({
  projects,
  jiraProjectKey,
  epicsAsInitiatives,
  onProjectChange,
  onEpicsAsChange,
}: {
  projects: { key: string; name: string }[];
  jiraProjectKey: string | null;
  epicsAsInitiatives: boolean;
  onProjectChange: (key: string) => void;
  onEpicsAsChange: (next: boolean) => void;
}) {
  const t = useTranslations('settings.importExport');

  if (projects.length === 0) {
    return <p className="text-sm text-muted-foreground">{t('jira.noProjects')}</p>;
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-4">
        <div className="w-64 space-y-1.5">
          <Label htmlFor="jira-project">{t('jira.project')}</Label>
          <Select value={jiraProjectKey ?? ''} onValueChange={onProjectChange}>
            <SelectTrigger id="jira-project" className="w-full">
              <SelectValue placeholder={t('jira.projectPlaceholder')} />
            </SelectTrigger>
            <SelectContent>
              {projects.map((project) => (
                <SelectItem key={project.key} value={project.key}>
                  {project.key} — {project.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="w-64 space-y-1.5">
          <Label htmlFor="jira-epics-as">{t('jira.epicsAs')}</Label>
          <Select
            value={epicsAsInitiatives ? 'initiatives' : 'issues'}
            onValueChange={(next) => onEpicsAsChange(next === 'initiatives')}
          >
            <SelectTrigger id="jira-epics-as" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="initiatives">{t('jira.epicsAsInitiatives')}</SelectItem>
              <SelectItem value="issues">{t('jira.epicsAsIssues')}</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>
      <p className="text-xs text-muted-foreground">{t('jira.scopeHint')}</p>
    </div>
  );
}
