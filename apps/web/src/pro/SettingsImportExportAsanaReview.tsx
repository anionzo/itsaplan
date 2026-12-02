'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  createAsanaImportJob,
  previewAsanaStates,
  type AsanaSectionsAs,
} from '@/lib/api/endpoints/proImportAsana';
import type { UnmatchedUserPolicy } from '@/lib/api/endpoints/importExport';
import { qk } from '@/services/queryKeys';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import SettingsCard from '@/components/common/page/SettingsCard';
import ListSkeleton from '@/components/common/skeleton/ListSkeleton';
import SettingsImportExportUnmatchedUserPolicy from '@/features/settings/components/import-export/SettingsImportExportUnmatchedUserPolicy';

// Shown once an Asana project is picked, before the job is created: the sections the
// project reports, each with the category itsaplan would map it to automatically, and
// how unmatched people are handled. Unlike the core sources the Asana create route
// takes no stateOverrides, so the mapping is a read-only preview of what the automatic
// mapping does. There is no member matching: the preview reports no members, and the
// worker matches people by email on its own.
export default function SettingsImportExportAsanaReview({
  projectKey,
  pat,
  projectGid,
  sectionsAs,
  onImported,
}: {
  projectKey: string;
  pat: string;
  projectGid: string;
  sectionsAs: AsanaSectionsAs;
  onImported: () => void;
}) {
  const t = useTranslations('settings.importExport');
  const stateTypes = useTranslations('display');
  const qc = useQueryClient();
  const preview = useQuery({
    queryKey: ['asanaPreview', projectKey, projectGid],
    queryFn: () => previewAsanaStates(projectKey, { pat, projectGid }),
  });
  const createJob = useMutation({
    mutationFn: () =>
      createAsanaImportJob(projectKey, {
        source: 'asana',
        pat,
        asanaProjectGid: projectGid,
        sectionsAs,
        unmatchedUserPolicy,
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.importJobs(projectKey) }),
  });
  const [unmatchedUserPolicy, setUnmatchedUserPolicy] = useState<UnmatchedUserPolicy>('unassigned');

  async function start() {
    try {
      await createJob.mutateAsync();
      toast.success(t('importStarted'));
      onImported();
    } catch {
      // Surfaced by the global mutation error toast; nothing local to do.
    }
  }

  if (preview.isPending) return <ListSkeleton rows={3} rowClassName="h-10" />;

  if (preview.isError) {
    return (
      <div className="space-y-2 text-sm">
        <p className="text-muted-foreground">{t('previewFailed')}</p>
        <Button variant="outline" size="sm" onClick={() => void preview.refetch()}>
          {t('tryAgain')}
        </Button>
      </div>
    );
  }

  const states = preview.data?.states ?? [];

  return (
    <div className="space-y-6">
      {states.length > 0 && (
        <div className="space-y-2">
          <Label>{t('stateMapping')}</Label>
          <SettingsCard className="max-h-64 divide-y divide-border/60 overflow-y-auto">
            {states.map((state) => (
              <div key={state.id} className="flex items-center justify-between gap-4 px-3 py-2">
                <span className="min-w-0 flex-1 truncate text-sm">{state.name}</span>
                <span className="shrink-0 text-sm text-muted-foreground">
                  {stateTypes(`stateTypes.${state.category}`)}
                </span>
              </div>
            ))}
          </SettingsCard>
          <p className="text-xs text-muted-foreground">{t('asana.stateMappingHint')}</p>
        </div>
      )}

      <SettingsImportExportUnmatchedUserPolicy
        value={unmatchedUserPolicy}
        onChange={setUnmatchedUserPolicy}
      />

      <Button disabled={createJob.isPending} onClick={() => void start()}>
        {createJob.isPending ? t('starting') : t('startImport')}
      </Button>
    </div>
  );
}
