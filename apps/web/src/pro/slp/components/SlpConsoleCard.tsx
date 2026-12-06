'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { ExternalLink } from 'lucide-react';
import { toast } from 'sonner';
import OnOffStatus from '@/components/common/fields/OnOffStatus';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { usePutSlpConsole, useSlpConsoleQuery } from '../services/slp.service';

export default function SlpConsoleCard({ teamId, canEdit }: { teamId: number; canEdit: boolean }) {
  const t = useTranslations('slp');
  const config = useSlpConsoleQuery(teamId);
  const put = usePutSlpConsole(teamId);
  const [origin, setOrigin] = useState('');
  const lastServerKey = useRef<string | undefined>(undefined);

  useEffect(() => {
    if (!config.data) return;
    const serverKey = `${teamId}:${config.data.consoleOrigin ?? ''}`;
    if (serverKey !== lastServerKey.current) {
      lastServerKey.current = serverKey;
      setOrigin(config.data.consoleOrigin ?? '');
    }
  }, [teamId, config.data]);

  if (config.isPending || !config.data) return null;

  const saved = config.data;
  const dirty = origin.trim() !== (saved.consoleOrigin ?? '');

  const save = async (patch: {
    consoleOrigin?: string | null;
    embedEnabled?: boolean;
    passwordSyncEnabled?: boolean;
  }) => {
    await put.mutateAsync(patch);
    toast.success(t('consoleSaved'));
  };

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle>{t('console')}</CardTitle>
            <CardDescription>{t('consoleDescription')}</CardDescription>
          </div>
          {saved.consoleOrigin && (
            <Button variant="outline" size="sm" asChild>
              <a href={saved.consoleOrigin} target="_blank" rel="noopener noreferrer">
                <ExternalLink className="size-4" />
                {t('consoleOpenExternal')}
              </a>
            </Button>
          )}
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {canEdit ? (
          <>
            <div className="flex flex-wrap items-end gap-2">
              <div className="min-w-64 flex-1 space-y-1">
                <label className="text-sm font-medium" htmlFor="slp-console-origin">
                  {t('consoleOriginLabel')}
                </label>
                <Input
                  id="slp-console-origin"
                  dir="ltr"
                  placeholder="https://paseo.example.com"
                  value={origin}
                  onChange={(event) => setOrigin(event.target.value)}
                />
              </div>
              <Button
                disabled={!dirty || put.isPending}
                onClick={() => save({ consoleOrigin: origin.trim() || null })}
              >
                {t('consoleSave')}
              </Button>
              {saved.consoleOrigin && (
                <Button
                  variant="outline"
                  disabled={put.isPending}
                  onClick={() => save({ consoleOrigin: null })}
                >
                  {t('consoleClear')}
                </Button>
              )}
            </div>
            <div className="space-y-3">
              <label className="flex items-center gap-2 text-sm">
                <Switch
                  checked={saved.embedEnabled}
                  disabled={put.isPending}
                  onCheckedChange={(embedEnabled) => save({ embedEnabled })}
                />
                {t('consoleEmbed')}
              </label>
              <div className="space-y-1">
                <label className="flex items-center gap-2 text-sm">
                  <Switch
                    checked={saved.passwordSyncEnabled}
                    disabled={put.isPending}
                    onCheckedChange={(passwordSyncEnabled) => save({ passwordSyncEnabled })}
                  />
                  {t('consolePasswordSync')}
                </label>
                <p className="ps-11 text-xs text-muted-foreground">
                  {t('consolePasswordSyncHint')}
                </p>
              </div>
            </div>
          </>
        ) : (
          <div className="space-y-2 text-sm">
            {saved.consoleOrigin && (
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{t('consoleOriginLabel')}:</span>
                <span dir="ltr" className="font-mono text-muted-foreground">
                  {saved.consoleOrigin}
                </span>
              </div>
            )}
            <OnOffStatus on={saved.embedEnabled}>{t('consoleEmbed')}</OnOffStatus>
            <OnOffStatus on={saved.passwordSyncEnabled}>{t('consolePasswordSync')}</OnOffStatus>
          </div>
        )}
        {!saved.consoleOrigin && (
          <p className="text-sm text-muted-foreground">{t('consoleNotConfigured')}</p>
        )}
      </CardContent>
    </Card>
  );
}
