'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Code, Link2, Pencil, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { useFormsQuery, useDeleteForm, useUpdateForm } from '@/services/forms.service';
import type { ProjectForm } from '@/lib/api/endpoints/forms';
import PageHeader from '@/components/common/page/PageHeader';
import SettingsCard from '@/components/common/page/SettingsCard';
import ListSkeleton from '@/components/common/skeleton/ListSkeleton';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { useShell } from '@/context/shellContext';
import { useSettingsSectionText } from '@/hooks/useSectionLabels';
import FormEditorDialog from './FormEditorDialog';

// The forms of the project: each with its public link, a switch taking requests or
// not, and the actions — copy the link, the embed snippet, edit, delete.
export default function FormsSettingsSection() {
  const text = useSettingsSectionText()('forms');
  const t = useTranslations('forms');
  const { project } = useShell();
  const projectKey = project?.project.ref ?? null;
  const query = useFormsQuery(projectKey);
  const update = useUpdateForm(projectKey ?? '');
  const remove = useDeleteForm(projectKey ?? '');
  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState<ProjectForm | null>(null);

  if (!projectKey) return null;

  const copy = (value: string, message: string) => {
    void navigator.clipboard.writeText(value).then(() => toast.success(message));
  };

  return (
    <div className="mx-auto w-full max-w-[1600px] px-4 pt-5 pb-6 sm:px-6 lg:px-8">
      <PageHeader
        title={text.label}
        description={text.description}
        className="mb-5"
        actions={
          <Button
            size="sm"
            onClick={() => {
              setEditing(null);
              setEditorOpen(true);
            }}
          >
            <Plus className="size-4" />
            {t('create')}
          </Button>
        }
      />
      <SettingsCard>
        {query.isLoading ? (
          <ListSkeleton rows={2} rowClassName="h-12" />
        ) : (
          <ul className="divide-y divide-border/50">
            {(query.data ?? []).map((row) => (
              <li key={row.id} className="grid grid-cols-[32%_32%_14%_22%] items-center px-4 py-3">
                <span className="min-w-0 truncate text-sm font-medium">{row.name}</span>
                <span className="min-w-0 truncate text-sm text-muted-foreground" dir="ltr">
                  /p/forms/{row.slug}
                </span>
                <span>
                  <Switch
                    checked={row.active}
                    onCheckedChange={(active) =>
                      update.mutate({ formId: row.id, patch: { active } })
                    }
                    aria-label={t('takesRequests')}
                  />
                </span>
                <span className="flex items-center justify-end gap-1">
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={t('copyLink')}
                    onClick={() =>
                      copy(`${window.location.origin}/p/forms/${row.slug}`, t('linkCopied'))
                    }
                  >
                    <Link2 className="size-4" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={t('copyEmbed')}
                    onClick={() =>
                      copy(
                        `<iframe src="${window.location.origin}/p/forms/${row.slug}" style="width:100%;min-height:480px;border:0"></iframe>`,
                        t('embedCopied'),
                      )
                    }
                  >
                    <Code className="size-4" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={t('edit')}
                    onClick={() => {
                      setEditing(row);
                      setEditorOpen(true);
                    }}
                  >
                    <Pencil className="size-4" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={t('delete')}
                    onClick={() => remove.mutate(row.id)}
                  >
                    <Trash2 className="size-4" />
                  </Button>
                </span>
              </li>
            ))}
            {(query.data ?? []).length === 0 && (
              <li className="px-4 py-6 text-sm text-muted-foreground">{t('empty')}</li>
            )}
          </ul>
        )}
      </SettingsCard>
      <FormEditorDialog
        projectKey={projectKey}
        form={editing}
        open={editorOpen}
        onOpenChange={setEditorOpen}
      />
    </div>
  );
}
