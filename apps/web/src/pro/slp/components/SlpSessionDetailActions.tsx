'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Copy, ExternalLink, Link2, SendHorizontal } from 'lucide-react';
import { toast } from 'sonner';
import type { SlpHub, SlpSession } from '@/lib/api/endpoints/slp';
import { Button } from '@/components/ui/button';
import { shellQuote } from '@/utils/shellQuote';
import { copyText } from '@/utils/clipboard';
import { paseoAgentUrl } from '../utils/paseoLinks';
import SlpSessionIssueDialog from './SlpSessionIssueDialog';

export default function SlpSessionDetailActions({
  teamId,
  hub,
  session,
  canEdit,
}: {
  teamId: number;
  hub: SlpHub | undefined;
  session: SlpSession;
  canEdit: boolean;
}) {
  const t = useTranslations('slp');
  const [issueDialog, setIssueDialog] = useState(false);
  const url = hub ? paseoAgentUrl(hub, session.agentId) : null;
  const host = session.host ?? hub?.host ?? null;
  const quotedAgentId = shellQuote(session.agentId);

  async function copy(command: string) {
    if (await copyText(command)) toast.success(t('copied'));
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      {url && (
        <Button asChild size="sm" variant="outline">
          <a href={url} target="_blank" rel="noreferrer">
            <ExternalLink />
            {t('openInPaseo')}
          </a>
        </Button>
      )}
      <Button
        size="sm"
        variant="outline"
        onClick={() => void copy(`paseo agent open ${quotedAgentId}`)}
      >
        <Copy />
        {t('copyReopen')}
      </Button>
      <Button
        size="sm"
        variant="outline"
        onClick={() => void copy(`paseo send ${quotedAgentId} --prompt-file prompt.md`)}
      >
        <SendHorizontal />
        {t('copySend')}
      </Button>
      {canEdit && (
        <Button size="sm" variant="outline" onClick={() => setIssueDialog(true)}>
          <Link2 />
          {t('editIssue')}
        </Button>
      )}
      {host && <span className="text-xs text-muted-foreground">{t('onHost', { host })}</span>}
      {issueDialog && (
        <SlpSessionIssueDialog
          teamId={teamId}
          session={session}
          onClose={() => setIssueDialog(false)}
        />
      )}
    </div>
  );
}
