import { useTranslations } from 'next-intl';
import type { ProjectAgent } from '@/lib/api/endpoints/agents';
import type { WorkflowStep } from '@/lib/api/endpoints/proWorkflows';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';

const LABEL = 'text-xs font-medium text-muted-foreground';

export default function WorkflowStepFields({
  name,
  prompt,
  agentId,
  sendBack,
  agents,
  earlierSteps,
  onNameChange,
  onPromptChange,
  onAgentIdChange,
  onSendBackChange,
}: {
  name: string;
  prompt: string;
  agentId: string;
  sendBack: string;
  agents: ProjectAgent[];
  earlierSteps: WorkflowStep[];
  onNameChange: (value: string) => void;
  onPromptChange: (value: string) => void;
  onAgentIdChange: (value: string) => void;
  onSendBackChange: (value: string) => void;
}) {
  const t = useTranslations('sections.workflows');
  return (
    <div className="space-y-4">
      <label className="block space-y-1.5">
        <span className={LABEL}>{t('stepName')}</span>
        <Input dir="auto" value={name} onChange={(event) => onNameChange(event.target.value)} />
      </label>
      <label className="block space-y-1.5">
        <span className={LABEL}>{t('agent')}</span>
        <Select value={agentId} onValueChange={onAgentIdChange}>
          <SelectTrigger className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {agents.map((agent) => (
              <SelectItem key={agent.id} value={String(agent.id)}>
                {agent.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </label>
      <label className="block space-y-1.5">
        <span className={LABEL}>{t('prompt')}</span>
        <Textarea
          dir="auto"
          rows={6}
          value={prompt}
          onChange={(event) => onPromptChange(event.target.value)}
        />
      </label>
      <label className="block space-y-1.5">
        <span className={LABEL}>{t('sendBackTo')}</span>
        <Select value={sendBack} onValueChange={onSendBackChange}>
          <SelectTrigger className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="none">{t('noSendBack')}</SelectItem>
            {earlierSteps.map((step) => (
              <SelectItem key={step.id} value={String(step.id)}>
                {step.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </label>
    </div>
  );
}
