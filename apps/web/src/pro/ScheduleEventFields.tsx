import type { ProjectDetail } from '@/lib/api/endpoints/projects';
import type { CustomField } from '@/lib/api/endpoints/customFields';
import { isActiveFilterSet, type FilterSet } from '@/utils/filters';
import FilterBar from '@/components/layout/FilterBar';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { SettingsScheduleField } from '@/features/settings/components/schedules/SettingsScheduleField';
import { useTranslations } from 'next-intl';

// The trigger settings of an issue-event schedule: which issues start a run, how long
// the run waits, and how many runs the schedule may start in an hour. An empty filter
// passes every issue.
export default function ScheduleEventFields({
  filters,
  onFiltersChange,
  delayMin,
  onDelayChange,
  cap,
  onCapChange,
  project,
  customFields,
}: {
  filters: FilterSet;
  onFiltersChange: (filters: FilterSet) => void;
  delayMin: string;
  onDelayChange: (value: string) => void;
  cap: string;
  onCapChange: (value: string) => void;
  project: ProjectDetail;
  customFields: CustomField[];
}) {
  const t = useTranslations('settings.schedules');
  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <Label>{t('eventFilters')}</Label>
        <FilterBar
          filters={filters}
          onChange={onFiltersChange}
          project={project}
          customFields={customFields}
        />
        {!isActiveFilterSet(filters) && (
          <p className="text-sm text-muted-foreground">{t('eventFiltersEmpty')}</p>
        )}
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <SettingsScheduleField htmlFor="schedule-delay" label={t('delay')}>
          <div className="flex items-center gap-2">
            <Input
              id="schedule-delay"
              type="number"
              min={0}
              max={1440}
              value={delayMin}
              onChange={(event) => onDelayChange(event.target.value)}
              className="w-24"
            />
            <span className="text-sm text-muted-foreground">{t('minutes')}</span>
          </div>
        </SettingsScheduleField>
        <SettingsScheduleField htmlFor="schedule-cap" label={t('maxRunsPerHour')}>
          <Input
            id="schedule-cap"
            type="number"
            min={1}
            max={100}
            value={cap}
            onChange={(event) => onCapChange(event.target.value)}
            placeholder={t('maxRunsPerHourUnlimited')}
            className="w-24"
          />
        </SettingsScheduleField>
      </div>
      <p className="text-sm text-muted-foreground">{t('eventHint')}</p>
    </div>
  );
}
