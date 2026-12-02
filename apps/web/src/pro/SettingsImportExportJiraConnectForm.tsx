import { useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import { useMutation } from '@tanstack/react-query';
import { testJiraConnection, type JiraCredentialInput } from '@/lib/api/endpoints/proImportJira';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import type { JiraConnection } from './SettingsImportExportJira';

type JiraDeployment = 'cloud' | 'datacenter';

// A Jira Cloud site (host, email, API token) or a Data Center instance (base URL,
// personal access token), checked live against Jira. Nothing is stored until an
// import is actually started. Opened again, it starts from the credential it
// connected with.
export default function SettingsImportExportJiraConnectForm({
  projectKey,
  initial,
  onTested,
}: {
  projectKey: string;
  initial: JiraConnection | null;
  onTested: (connection: JiraConnection) => void;
}) {
  const t = useTranslations('settings.importExport');
  const testConnection = useMutation({
    mutationFn: (input: JiraCredentialInput) => testJiraConnection(projectKey, input),
  });
  const [deployment, setDeployment] = useState<JiraDeployment>(
    initial?.credentials.baseUrl ? 'datacenter' : 'cloud',
  );
  const [host, setHost] = useState(initial?.credentials.host ?? '');
  const [email, setEmail] = useState(initial?.credentials.email ?? '');
  const [apiToken, setApiToken] = useState(initial?.credentials.apiToken ?? '');
  const [baseUrl, setBaseUrl] = useState(initial?.credentials.baseUrl ?? '');
  const [pat, setPat] = useState(initial?.credentials.pat ?? '');

  const credentials: JiraCredentialInput =
    deployment === 'cloud'
      ? { host: host.trim(), email: email.trim(), apiToken: apiToken.trim() }
      : { baseUrl: baseUrl.trim(), pat: pat.trim() };
  const complete = Object.values(credentials).every((value) => value !== '');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      const result = await testConnection.mutateAsync(credentials);
      onTested({ credentials, projects: result.projects });
    } catch {
      // Surfaced by the global mutation error toast; nothing local to do.
    }
  }

  return (
    <form onSubmit={(event) => void submit(event)} autoComplete="off" className="space-y-6">
      <div className="grid items-start gap-x-6 gap-y-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="jira-deployment">{t('jira.deployment')}</Label>
          <Select
            value={deployment}
            onValueChange={(next) => setDeployment(next as JiraDeployment)}
          >
            <SelectTrigger id="jira-deployment" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="cloud">{t('jira.deploymentCloud')}</SelectItem>
              <SelectItem value="datacenter">{t('jira.deploymentDataCenter')}</SelectItem>
            </SelectContent>
          </Select>
        </div>
        {deployment === 'cloud' ? (
          <>
            <div className="space-y-1.5">
              <Label htmlFor="jira-host">{t('jira.host')}</Label>
              <Input
                id="jira-host"
                type="url"
                inputMode="url"
                dir="ltr"
                placeholder="https://your-domain.atlassian.net"
                value={host}
                onChange={(event) => setHost(event.target.value)}
                required
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="jira-email">{t('jira.email')}</Label>
              <Input
                id="jira-email"
                type="email"
                autoComplete="off"
                dir="ltr"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                required
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="jira-api-token">{t('jira.apiToken')}</Label>
              <Input
                id="jira-api-token"
                type="password"
                autoComplete="new-password"
                data-1p-ignore
                data-lpignore="true"
                value={apiToken}
                onChange={(event) => setApiToken(event.target.value)}
                aria-describedby="jira-api-token-hint"
                required
              />
              <p id="jira-api-token-hint" className="text-xs text-muted-foreground">
                {t('jira.apiTokenHint')}
              </p>
            </div>
          </>
        ) : (
          <>
            <div className="space-y-1.5">
              <Label htmlFor="jira-base-url">{t('jira.baseUrl')}</Label>
              <Input
                id="jira-base-url"
                type="url"
                inputMode="url"
                dir="ltr"
                placeholder="https://jira.example.com"
                value={baseUrl}
                onChange={(event) => setBaseUrl(event.target.value)}
                aria-describedby="jira-base-url-hint"
                required
              />
              <p id="jira-base-url-hint" className="text-xs text-muted-foreground">
                {t('jira.baseUrlHint')}
              </p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="jira-pat">{t('jira.pat')}</Label>
              <Input
                id="jira-pat"
                type="password"
                autoComplete="new-password"
                data-1p-ignore
                data-lpignore="true"
                value={pat}
                onChange={(event) => setPat(event.target.value)}
                aria-describedby="jira-pat-hint"
                required
              />
              <p id="jira-pat-hint" className="text-xs text-muted-foreground">
                {t('jira.patHint')}
              </p>
            </div>
          </>
        )}
      </div>
      <Button type="submit" disabled={testConnection.isPending || !complete}>
        {testConnection.isPending ? t('testing') : t('testConnection')}
      </Button>
    </form>
  );
}
