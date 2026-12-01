'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { useWorkspaceEmailDomainsQuery } from '@/services/workspaces.service';
import { useAddWorkspaceSsoProvider } from '@/services/sso.service';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

// Registration of one SAML or OIDC connection. What the IdP hands the workspace owner:
// for OIDC the discovery endpoint and client credentials, for SAML the sign-in URL,
// entity id and signing certificate. The domain must already be verified under email
// domains — the api refuses anything else, so the picker only offers verified ones.
export default function WorkspaceSsoProviderDialog({
  workspaceId,
  open,
  onOpenChange,
}: {
  workspaceId: number;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations('forms.sso');
  const domains = useWorkspaceEmailDomainsQuery(workspaceId);
  const add = useAddWorkspaceSsoProvider(workspaceId);
  const [type, setType] = useState<'oidc' | 'saml'>('oidc');
  const [domain, setDomain] = useState('');
  const [issuer, setIssuer] = useState('');
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [discovery, setDiscovery] = useState('');
  const [entryPoint, setEntryPoint] = useState('');
  const [entityId, setEntityId] = useState('');
  const [cert, setCert] = useState('');

  const verified = (domains.data ?? []).filter((row) => row.verified);

  async function submit() {
    const input =
      type === 'oidc'
        ? {
            domain,
            oidcConfig: {
              issuer: issuer.trim(),
              clientId: clientId.trim(),
              clientSecret: clientSecret.trim(),
              discoveryEndpoint: discovery.trim(),
              pkce: true,
              scopes: ['openid', 'profile', 'email'],
              tokenEndpointAuthentication: 'client_secret_basic',
            },
          }
        : {
            domain,
            samlConfig: {
              issuer: entityId.trim(),
              entryPoint: entryPoint.trim(),
              cert: cert.trim(),
              idpMetadata: { entityID: entityId.trim() },
            },
          };
    try {
      await add.mutateAsync(input);
      toast.success(t('added'));
      onOpenChange(false);
    } catch {
      // The failure already surfaced through the global mutation error toast.
    }
  }

  const ready =
    domain.length > 0 &&
    (type === 'oidc'
      ? issuer.trim() && clientId.trim() && clientSecret.trim() && discovery.trim()
      : entityId.trim() && entryPoint.trim() && cert.trim());

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('createTitle')}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label>{t('type')}</Label>
              <Select value={type} onValueChange={(value) => setType(value as 'oidc' | 'saml')}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="oidc">OpenID Connect</SelectItem>
                  <SelectItem value="saml">SAML 2.0</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>{t('domain')}</Label>
              <Select value={domain} onValueChange={setDomain}>
                <SelectTrigger>
                  <SelectValue placeholder="example.com" />
                </SelectTrigger>
                <SelectContent>
                  {verified.map((row) => (
                    <SelectItem key={row.id} value={row.domain}>
                      {row.domain}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          {verified.length === 0 && (
            <p className="text-sm text-muted-foreground">{t('noVerifiedDomains')}</p>
          )}
          {type === 'oidc' ? (
            <>
              <div className="space-y-1.5">
                <Label>{t('discovery')}</Label>
                <Input
                  value={discovery}
                  onChange={(event) => setDiscovery(event.target.value)}
                  placeholder="https://idp.example.com/.well-known/openid-configuration"
                  dir="ltr"
                />
              </div>
              <div className="space-y-1.5">
                <Label>{t('issuer')}</Label>
                <Input
                  value={issuer}
                  onChange={(event) => setIssuer(event.target.value)}
                  placeholder="https://idp.example.com"
                  dir="ltr"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label>{t('clientId')}</Label>
                  <Input
                    value={clientId}
                    onChange={(event) => setClientId(event.target.value)}
                    dir="ltr"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>{t('clientSecret')}</Label>
                  <Input
                    type="password"
                    value={clientSecret}
                    onChange={(event) => setClientSecret(event.target.value)}
                    dir="ltr"
                  />
                </div>
              </div>
            </>
          ) : (
            <>
              <div className="space-y-1.5">
                <Label>{t('entryPoint')}</Label>
                <Input
                  value={entryPoint}
                  onChange={(event) => setEntryPoint(event.target.value)}
                  placeholder="https://idp.example.com/saml/sso"
                  dir="ltr"
                />
              </div>
              <div className="space-y-1.5">
                <Label>{t('entityId')}</Label>
                <Input
                  value={entityId}
                  onChange={(event) => setEntityId(event.target.value)}
                  placeholder="https://idp.example.com/saml"
                  dir="ltr"
                />
              </div>
              <div className="space-y-1.5">
                <Label>{t('certificate')}</Label>
                <Textarea
                  value={cert}
                  onChange={(event) => setCert(event.target.value)}
                  rows={5}
                  placeholder="-----BEGIN CERTIFICATE-----"
                  dir="ltr"
                  className="font-mono text-xs"
                />
              </div>
            </>
          )}
        </div>
        <DialogFooter>
          <Button onClick={() => void submit()} disabled={add.isPending || !ready}>
            {t('add')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
