'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import type { HttpToolParam } from '@/lib/api/endpoints/agentTools';
import type { ToolEditorProps } from '@/features/teams/types/toolSource';
import {
  useHttpToolsQuery,
  useCreateHttpTool,
  useUpdateHttpTool,
} from '@/services/customTools.service';
import {
  useIntegrationOptionsQuery,
  useIntegrationCatalogQuery,
} from '@/services/integrations.service';
import { useTeamQuery } from '@/services/teams.service';
import HttpToolParamsEditor from './HttpToolParamsEditor';
import Modal from '@/components/common/overlay/Modal';
import { CredentialDialog } from '@/features/teams/components/integrations/CredentialDialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

const NEW_CONNECTION = '__new__';

// The panel a team defines one of its own HTTP tools in: title, connection, method,
// path template with {param} placeholders and the parameters table. Fixed parameters
// are merged into every call and never shown to the agent. The form never submits an
// outer form: the agent editor renders it inside its own, so every button is type=button
// and the save goes through click, not submit.
export default function HttpToolEditor({ teamId, tool, onClose, onCreated }: ToolEditorProps) {
  const t = useTranslations('teams.tools');
  const te = useTranslations('teams.tools.ownToolEditor');
  const tc = useTranslations('common');
  const team = useTeamQuery(teamId).data;
  const definitions = useHttpToolsQuery(teamId).data ?? [];
  const existing = tool ? definitions.find((row) => row.id === tool.id) : undefined;
  const connections = useIntegrationOptionsQuery(teamId, 'service').data ?? [];
  const catalog = useIntegrationCatalogQuery(teamId).data ?? [];
  const create = useCreateHttpTool(teamId);
  const update = useUpdateHttpTool(teamId);

  const [label, setLabel] = useState('');
  const [description, setDescription] = useState('');
  const [method, setMethod] = useState<'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'>('GET');
  const [path, setPath] = useState('');
  const [credentialId, setCredentialId] = useState('');
  const [params, setParams] = useState<HttpToolParam[]>([]);
  const [connecting, setConnecting] = useState(false);

  useEffect(() => {
    if (!existing) return;
    setLabel(existing.label);
    setDescription(existing.description);
    setMethod(existing.method);
    setPath(existing.path);
    setCredentialId(existing.credentialId != null ? String(existing.credentialId) : '');
    setParams((existing.params as HttpToolParam[]) ?? []);
  }, [existing]);

  const valid =
    label.trim() !== '' &&
    path.trim() !== '' &&
    params.every((param) => param.name.trim() !== '' && (!param.fixed || param.value != null));

  async function save() {
    const input = {
      label: label.trim(),
      description: description.trim(),
      method,
      path: path.trim(),
      credentialId: credentialId ? Number(credentialId) : null,
      params: params.map((param) => ({ ...param, name: param.name.trim() })),
    };
    try {
      if (existing) {
        await update.mutateAsync({ toolId: existing.id, ...input });
        toast.success(te('saved'));
        onClose();
      } else {
        const created = await create.mutateAsync(input);
        toast.success(te('saved'));
        onCreated?.(created.id);
        onClose();
      }
    } catch {
      // The failure already surfaced through the global mutation error toast.
    }
  }

  return (
    <Modal
      title={existing ? te('editTitle') : t('ownToolPreview.heading')}
      scope={team?.name}
      onClose={onClose}
      wide="xl"
    >
      <div className="flex flex-col gap-4 px-6 py-4">
        <div className="flex flex-col gap-1.5">
          <Label>{t('ownToolPreview.title')}</Label>
          <Input
            value={label}
            onChange={(event) => setLabel(event.target.value)}
            placeholder={t('ownToolPreview.titleValue')}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label>{te('description')}</Label>
          <Textarea
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            rows={2}
            placeholder={te('descriptionHint')}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label>{t('ownToolPreview.connection')}</Label>
          <Select
            value={credentialId}
            onValueChange={(value) => {
              if (value === NEW_CONNECTION) setConnecting(true);
              else setCredentialId(value);
            }}
          >
            <SelectTrigger>
              <SelectValue placeholder={t('ownToolPreview.connectionValue')} />
            </SelectTrigger>
            <SelectContent>
              {connections.map((connection) => (
                <SelectItem key={connection.id} value={String(connection.id)}>
                  {connection.label ?? te('connectionFallback', { id: connection.id })}
                </SelectItem>
              ))}
              <SelectItem value={NEW_CONNECTION}>{te('newConnection')}</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="flex gap-2">
          <div className="flex flex-col gap-1.5">
            <Label>{te('method')}</Label>
            <Select value={method} onValueChange={(value) => setMethod(value as typeof method)}>
              <SelectTrigger className="w-32">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const).map((option) => (
                  <SelectItem key={option} value={option}>
                    {option}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex flex-1 flex-col gap-1.5">
            <Label>{t('ownToolPreview.path')}</Label>
            <Input
              value={path}
              onChange={(event) => setPath(event.target.value)}
              placeholder="/posts/{postId}"
              dir="ltr"
            />
          </div>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label>{t('ownToolPreview.params')}</Label>
          <HttpToolParamsEditor params={params} onChange={setParams} />
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose}>
            {tc('cancel')}
          </Button>
          <Button
            type="button"
            disabled={!valid || create.isPending || update.isPending}
            onClick={() => void save()}
          >
            {tc('save')}
          </Button>
        </div>
      </div>
      {connecting && team && (
        <CredentialDialog
          teamId={teamId}
          teamName={team.name}
          catalog={catalog}
          existing={null}
          integration="http"
          onClose={(created) => {
            if (created) setCredentialId(String(created.id));
            setConnecting(false);
          }}
        />
      )}
    </Modal>
  );
}
