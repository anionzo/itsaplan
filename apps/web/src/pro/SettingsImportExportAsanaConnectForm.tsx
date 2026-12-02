import { useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import { useMutation } from '@tanstack/react-query';
import { testAsanaConnection } from '@/lib/api/endpoints/proImportAsana';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import type { AsanaConnection } from './SettingsImportExportAsana';

// An Asana personal access token, checked live against Asana. Nothing is stored until
// an import is actually started. Opened again, it starts from the token it connected with.
export default function SettingsImportExportAsanaConnectForm({
  projectKey,
  initial,
  onTested,
}: {
  projectKey: string;
  initial: AsanaConnection | null;
  onTested: (connection: AsanaConnection) => void;
}) {
  const t = useTranslations('settings.importExport');
  const testConnection = useMutation({
    mutationFn: (input: { pat: string }) => testAsanaConnection(projectKey, input),
  });
  const [pat, setPat] = useState(initial?.pat ?? '');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const input = { pat: pat.trim() };
    try {
      const result = await testConnection.mutateAsync(input);
      onTested({ ...input, workspaces: result.workspaces });
    } catch {
      // Surfaced by the global mutation error toast; nothing local to do.
    }
  }

  return (
    <form onSubmit={(event) => void submit(event)} autoComplete="off" className="space-y-6">
      <div className="grid items-start gap-x-6 gap-y-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="asana-pat">{t('asana.pat')}</Label>
          <Input
            id="asana-pat"
            type="password"
            autoComplete="new-password"
            data-1p-ignore
            data-lpignore="true"
            value={pat}
            onChange={(event) => setPat(event.target.value)}
            aria-describedby="asana-pat-hint"
            required
          />
          <p id="asana-pat-hint" className="text-xs text-muted-foreground">
            {t('asana.patHint')}
          </p>
        </div>
      </div>
      <Button type="submit" disabled={testConnection.isPending || pat.trim() === ''}>
        {testConnection.isPending ? t('testing') : t('testConnection')}
      </Button>
    </form>
  );
}
