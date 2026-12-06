'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { ExternalLink } from 'lucide-react';
import { toast } from 'sonner';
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

  useEffect(() => {
    if (config.data) setOrigin(config.data.consoleOrigin ?? '');
  }, [config.data]);

  if (config.isPending || !config.data) return null;

  const saved = config.data;
  const dirty = origin.trim() !== (saved.consoleOrigin ?? '');

  const save = async (patch: { consoleOrigin?: string | null; embedEnabled?: boolean }) => {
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
              <a href={saved.consoleOrigin} target="_blank" rel="noreferrer">
                <ExternalLink className="size-4" />
                {t('consoleOpenExternal')}
              </a>
            </Button>
          )}
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {canEdit && (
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
            <label className="flex items-center gap-2 pb-2 text-sm">
              <Switch
                checked={saved.embedEnabled}
                disabled={put.isPending}
                onCheckedChange={(embedEnabled) => save({ embedEnabled })}
              />
              {t('consoleEmbed')}
            </label>
          </div>
        )}
        {!saved.consoleOrigin ? (
          <p className="text-sm text-muted-foreground">{t('consoleNotConfigured')}</p>
        ) : saved.embedEnabled ? (
          <iframe
            title={t('console')}
            src={saved.consoleOrigin}
            className="h-[70vh] w-full rounded-md border bg-background"
          />
        ) : null}
      </CardContent>
    </Card>
  );
}
