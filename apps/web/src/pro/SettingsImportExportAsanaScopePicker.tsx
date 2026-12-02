import { useTranslations } from 'next-intl';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import type { AsanaSectionsAs, AsanaWorkspaceOption } from '@/lib/api/endpoints/proImportAsana';

// The workspaces the tested token can see, one project of the picked workspace, and
// what the project's sections import as. This component only picks; the parent shows
// the review for the picked project.
export default function SettingsImportExportAsanaScopePicker({
  workspaces,
  workspace,
  projectGid,
  sectionsAs,
  onWorkspaceChange,
  onProjectChange,
  onSectionsAsChange,
}: {
  workspaces: AsanaWorkspaceOption[];
  workspace: AsanaWorkspaceOption | null;
  projectGid: string | null;
  sectionsAs: AsanaSectionsAs;
  onWorkspaceChange: (workspace: AsanaWorkspaceOption | null) => void;
  onProjectChange: (gid: string) => void;
  onSectionsAsChange: (next: AsanaSectionsAs) => void;
}) {
  const t = useTranslations('settings.importExport');

  if (workspaces.length === 0) {
    return <p className="text-sm text-muted-foreground">{t('asana.noWorkspaces')}</p>;
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-4">
        <div className="w-64 space-y-1.5">
          <Label htmlFor="asana-workspace">{t('asana.workspace')}</Label>
          <Select
            value={workspace?.gid ?? ''}
            onValueChange={(gid) =>
              onWorkspaceChange(workspaces.find((option) => option.gid === gid) ?? null)
            }
          >
            <SelectTrigger id="asana-workspace" className="w-full">
              <SelectValue placeholder={t('asana.workspacePlaceholder')} />
            </SelectTrigger>
            <SelectContent>
              {workspaces.map((option) => (
                <SelectItem key={option.gid} value={option.gid}>
                  {option.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {workspace && (
          <div className="w-64 space-y-1.5">
            <Label htmlFor="asana-project">{t('asana.project')}</Label>
            <Select value={projectGid ?? ''} onValueChange={onProjectChange}>
              <SelectTrigger id="asana-project" className="w-full">
                <SelectValue placeholder={t('asana.projectPlaceholder')} />
              </SelectTrigger>
              <SelectContent>
                {workspace.projects.map((project) => (
                  <SelectItem key={project.gid} value={project.gid}>
                    {project.archived
                      ? t('asana.archivedProject', { name: project.name })
                      : project.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
        <div className="w-64 space-y-1.5">
          <Label htmlFor="asana-sections-as">{t('asana.sectionsAs')}</Label>
          <Select
            value={sectionsAs}
            onValueChange={(next) => onSectionsAsChange(next as AsanaSectionsAs)}
          >
            <SelectTrigger id="asana-sections-as" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="labels">{t('asana.sectionsAsLabels')}</SelectItem>
              <SelectItem value="initiatives">{t('asana.sectionsAsInitiatives')}</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>
      <p className="text-xs text-muted-foreground">{t('asana.scopeHint')}</p>
    </div>
  );
}
