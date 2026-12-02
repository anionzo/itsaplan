'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import type { ProjectAgent } from '@/lib/api/endpoints/agents';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useCreateProWorkflow } from '../services/workflows.service';
import WorkflowCreateFields from './WorkflowCreateFields';

// A workflow needs one chain step at creation time in M1, so the create dialog
// asks for the workflow and that first step together.
export default function WorkflowCreateDialog({
  projectKey,
  agents,
  open,
  onOpenChange,
  onCreated,
}: {
  projectKey: string;
  agents: ProjectAgent[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (workflowId: number) => void;
}) {
  const t = useTranslations('sections.workflows');
  const tCommon = useTranslations('common');
  const create = useCreateProWorkflow(projectKey);
  const [name, setName] = useState('');
  const [stepName, setStepName] = useState('');
  const [agentId, setAgentId] = useState('');
  const [prompt, setPrompt] = useState('');

  useEffect(() => {
    if (!open) return;
    setName('');
    setStepName(t('defaultStepName', { number: 1 }));
    setAgentId((current) => current || String(agents[0]?.id ?? ''));
    setPrompt('');
  }, [open, agents, t]);

  const submit = async () => {
    const workflow = await create.mutateAsync({
      name: name.trim(),
      steps: [{ agentId: Number(agentId), name: stepName.trim(), prompt }],
    });
    onOpenChange(false);
    onCreated(workflow.id);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('createTitle')}</DialogTitle>
        </DialogHeader>
        <WorkflowCreateFields
          name={name}
          stepName={stepName}
          agentId={agentId}
          prompt={prompt}
          agents={agents}
          onNameChange={setName}
          onStepNameChange={setStepName}
          onAgentIdChange={setAgentId}
          onPromptChange={setPrompt}
        />
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {tCommon('cancel')}
          </Button>
          <Button
            disabled={!name.trim() || !stepName.trim() || !agentId || create.isPending}
            onClick={() => void submit()}
          >
            {t('create')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
