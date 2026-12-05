'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Hash } from 'lucide-react';
import type { SlpSession } from '@/lib/api/endpoints/slp';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import Modal from '@/components/common/overlay/Modal';
import ArchivedBadge from '@/components/common/ArchivedBadge';
import { Button } from '@/components/ui/button';
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command';
import { usePatchSlpSession, useSlpIssueSearchQuery } from '../services/slp.service';

export default function SlpSessionIssueDialog({
  teamId,
  session,
  onClose,
}: {
  teamId: number;
  session: SlpSession;
  onClose: () => void;
}) {
  const t = useTranslations('slp');
  const tCommon = useTranslations('common');
  const [query, setQuery] = useState('');
  const term = useDebouncedValue(query.trim(), 250);
  const patch = usePatchSlpSession(teamId);
  const search = useSlpIssueSearchQuery(teamId, term, term.length > 0);

  async function setIssue(issueId: number | null) {
    await patch.mutateAsync({
      hubId: session.hubId,
      agentId: session.agentId,
      patch: { issueId, issueLinkLocked: true },
    });
    onClose();
  }

  return (
    <Modal title={t('editIssue')} description={t('editIssueDescription')} onClose={onClose}>
      <div className="space-y-3 px-6 pb-6">
        {session.issueId != null && (
          <div className="flex items-center justify-between rounded-md border px-3 py-2 text-sm">
            <span className="min-w-0 truncate">{session.issueKey ?? session.issueId}</span>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => void setIssue(null)}
              disabled={patch.isPending}
            >
              {tCommon('clear')}
            </Button>
          </div>
        )}
        <Command shouldFilter={false} className="rounded-md border">
          <CommandInput
            value={query}
            onValueChange={setQuery}
            placeholder={t('issueSearchPrompt')}
          />
          <CommandList>
            <CommandEmpty>{term ? t('issueNoMatches') : t('issueTypeToSearch')}</CommandEmpty>
            {(search.data ?? []).map((hit) => (
              <CommandItem
                key={hit.id}
                value={String(hit.id)}
                disabled={patch.isPending}
                onSelect={() => void setIssue(hit.id)}
              >
                <Hash />
                <span className="min-w-0 flex-1 truncate" dir="auto">
                  {hit.title}
                </span>
                {hit.archived && <ArchivedBadge />}
                <span className="shrink-0 font-mono text-xs text-muted-foreground">
                  {hit.identifier}
                </span>
              </CommandItem>
            ))}
          </CommandList>
        </Command>
      </div>
    </Modal>
  );
}
