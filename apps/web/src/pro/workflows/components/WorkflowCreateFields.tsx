import { useTranslations } from 'next-intl';
import type { ProjectAgent } from '@/lib/api/endpoints/agents';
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

export default function WorkflowCreateFields({
  name,
  stepName,
  agentId,
  prompt,
  agents,
  onNameChange,
  onStepNameChange,
  onAgentIdChange,
  onPromptChange,
}: {
  name: string;
  stepName: string;
  agentId: string;
  prompt: string;
  agents: ProjectAgent[];
  onNameChange: (value: string) => void;
  onStepNameChange: (value: string) => void;
  onAgentIdChange: (value: string) => void;
  onPromptChange: (value: string) => void;
}) {
  const t = useTranslations('sections.workflows');
  return (
    <div className="space-y-4">
      <label className="block space-y-1.5">
        <span className={LABEL}>{t('workflowName')}</span>
        <Input dir="auto" value={name} onChange={(event) => onNameChange(event.target.value)} />
      </label>
      <label className="block space-y-1.5">
        <span className={LABEL}>{t('stepName')}</span>
        <Input
          dir="auto"
          value={stepName}
          onChange={(event) => onStepNameChange(event.target.value)}
        />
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
          rows={5}
          value={prompt}
          placeholder={t('promptPlaceholder')}
          onChange={(event) => onPromptChange(event.target.value)}
        />
      </label>
    </div>
  );
}
