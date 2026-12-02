'use client';

import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import type { ProjectAgent } from '@/lib/api/endpoints/agents';
import type { AgentWorkflow, WorkflowStep } from '@/lib/api/endpoints/proWorkflows';
import ConfirmDialog from '@/components/common/overlay/ConfirmDialog';
import { Button } from '@/components/ui/button';
import { useUpdateProWorkflow } from '../services/workflows.service';
import { chainPayload } from '../utils/workflowCanvas';
import WorkflowStepActions from './WorkflowStepActions';
import WorkflowStepFields from './WorkflowStepFields';

// The selected step's editor. Saving writes the whole chain back with the M1
// replacement semantics, so ordering, agent, prompt and the send-back link stay
// one consistent transaction on the API.
export default function WorkflowStepInspector({
  projectKey,
  workflow,
  step,
  agents,
  onClose,
}: {
  projectKey: string;
  workflow: AgentWorkflow;
  step: WorkflowStep;
  agents: ProjectAgent[];
  onClose: () => void;
}) {
  const t = useTranslations('sections.workflows');
  const update = useUpdateProWorkflow(projectKey);
  const [name, setName] = useState(step.name);
  const [prompt, setPrompt] = useState(step.prompt);
  const [agentId, setAgentId] = useState(step.agentId == null ? '' : String(step.agentId));
  const [sendBack, setSendBack] = useState(String(step.sendBackStepId ?? 'none'));
  const [confirmDelete, setConfirmDelete] = useState(false);
  const index = workflow.steps.findIndex((one) => one.id === step.id);

  useEffect(() => {
    setName(step.name);
    setPrompt(step.prompt);
    setAgentId(step.agentId == null ? '' : String(step.agentId));
    setSendBack(String(step.sendBackStepId ?? 'none'));
  }, [step.id, step.name, step.prompt, step.agentId, step.sendBackStepId]);

  const saveChain = async (steps: WorkflowStep[]) => {
    await update.mutateAsync({ workflowId: workflow.id, patch: { steps: chainPayload(steps) } });
  };

  const save = async () => {
    const steps = workflow.steps.map((one) =>
      one.id === step.id
        ? {
            ...one,
            name: name.trim(),
            prompt,
            agentId: Number(agentId),
            sendBackStepId: sendBack === 'none' ? null : Number(sendBack),
          }
        : one,
    );
    await saveChain(steps);
    toast.success(t('stepSaved'));
  };

  const move = (delta: -1 | 1) => {
    const steps = [...workflow.steps];
    const other = index + delta;
    [steps[index], steps[other]] = [steps[other]!, steps[index]!];
    void saveChain(steps);
  };

  const remove = async () => {
    const steps = workflow.steps
      .filter((one) => one.id !== step.id)
      .map((one) => (one.sendBackStepId === step.id ? { ...one, sendBackStepId: null } : one));
    await saveChain(steps);
    setConfirmDelete(false);
    onClose();
  };

  return (
    <aside className="absolute end-4 top-12 z-20 flex max-h-[calc(100%-4rem)] w-80 flex-col overflow-y-auto rounded-lg border bg-card p-4 shadow-lg">
      <div className="mb-4 flex items-center gap-2">
        <h2 className="min-w-0 flex-1 truncate text-sm font-semibold">{step.name}</h2>
        <Button variant="ghost" size="icon" onClick={onClose} aria-label={t('close')}>
          <X className="size-4" />
        </Button>
      </div>
      <WorkflowStepFields
        name={name}
        prompt={prompt}
        agentId={agentId}
        sendBack={sendBack}
        agents={agents}
        earlierSteps={workflow.steps.slice(0, index)}
        onNameChange={setName}
        onPromptChange={setPrompt}
        onAgentIdChange={setAgentId}
        onSendBackChange={setSendBack}
      />
      <WorkflowStepActions
        first={index <= 0}
        last={index === workflow.steps.length - 1}
        only={workflow.steps.length <= 1}
        busy={update.isPending}
        saveDisabled={!name.trim() || !agentId}
        onMoveEarlier={() => move(-1)}
        onMoveLater={() => move(1)}
        onDelete={() => setConfirmDelete(true)}
        onSave={() => void save()}
      />
      {confirmDelete && (
        <ConfirmDialog
          title={t('removeStepTitle')}
          confirmLabel={t('removeStep')}
          onConfirm={remove}
          onClose={() => setConfirmDelete(false)}
        >
          <p className="text-sm text-muted-foreground">{t('removeStepConfirm')}</p>
        </ConfirmDialog>
      )}
    </aside>
  );
}
