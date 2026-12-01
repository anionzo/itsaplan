import {
  CirclePlus,
  Clock,
  MessageSquare,
  SquareKanban,
  Tag,
  UserRound,
  type LucideIcon,
} from 'lucide-react';
import type { AgentScheduleType } from '@/lib/api/endpoints/agentSchedules';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { SettingsScheduleField } from '@/features/settings/components/schedules/SettingsScheduleField';
import { useTranslations } from 'next-intl';

// The trigger types of this build: the two core ones plus the four issue events the
// fork's schedules feature adds. The keys are fixed strings the api knows.
export const ISSUE_EVENT_TYPES = [
  'issue.created',
  'issue.assigned',
  'issue.label_added',
  'comment.created',
] as const;

export const isIssueEventType = (type: string) =>
  (ISSUE_EVENT_TYPES as readonly string[]).includes(type);

const EVENT_ICONS: Record<(typeof ISSUE_EVENT_TYPES)[number], LucideIcon> = {
  'issue.created': CirclePlus,
  'issue.assigned': UserRound,
  'issue.label_added': Tag,
  'comment.created': MessageSquare,
};

export default function ScheduleTypeField({
  value,
  onChange,
}: {
  value: AgentScheduleType;
  onChange: (value: AgentScheduleType) => void;
}) {
  const t = useTranslations('settings.schedules');
  return (
    <SettingsScheduleField htmlFor="schedule-type" label={t('type')}>
      <Select value={value} onValueChange={(next) => onChange(next as AgentScheduleType)}>
        <SelectTrigger id="schedule-type" className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="cron">
            <Clock />
            {t('types.cron')}
          </SelectItem>
          <SelectItem value="status">
            <SquareKanban />
            {t('types.status')}
          </SelectItem>
          <SelectSeparator />
          <SelectGroup>
            <SelectLabel>{t('groups.issue')}</SelectLabel>
            {ISSUE_EVENT_TYPES.map((key) => {
              const Icon = EVENT_ICONS[key];
              const [domain, event] = key.split('.') as ['issue' | 'comment', string];
              return (
                <SelectItem key={key} value={key}>
                  <Icon />
                  {t(`events.${domain}.${event}` as Parameters<typeof t>[0])}
                </SelectItem>
              );
            })}
          </SelectGroup>
        </SelectContent>
      </Select>
    </SettingsScheduleField>
  );
}
