'use client';

import { useTranslations } from 'next-intl';
import type { SlpHub } from '@/lib/api/endpoints/slp';
import { slpStateKey } from '../utils/slpState';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

export interface SlpFilters {
  hubId: string;
  project: string;
  role: string;
  state: string;
  q: string;
}

const STATES = ['running', 'idle', 'closed', 'archived', 'handed_off', 'unknown'];

export default function SlpSessionFilters({
  hubs,
  filters,
  onChange,
}: {
  hubs: SlpHub[];
  filters: SlpFilters;
  onChange: (filters: SlpFilters) => void;
}) {
  const t = useTranslations('slp');
  return (
    <div className="grid gap-2 md:grid-cols-[1fr_150px_150px_170px_170px]">
      <Input
        value={filters.q}
        onChange={(event) => onChange({ ...filters, q: event.target.value })}
        placeholder={t('searchPlaceholder')}
      />
      <Input
        value={filters.project}
        onChange={(event) => onChange({ ...filters, project: event.target.value })}
        placeholder={t('project')}
      />
      <Input
        value={filters.role}
        onChange={(event) => onChange({ ...filters, role: event.target.value })}
        placeholder={t('role')}
      />
      <Select
        value={filters.hubId || 'all'}
        onValueChange={(hubId) => onChange({ ...filters, hubId: hubId === 'all' ? '' : hubId })}
      >
        <SelectTrigger>
          <SelectValue placeholder={t('allHubs')} />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="all">{t('allHubs')}</SelectItem>
          {hubs.map((hub) => (
            <SelectItem key={hub.id} value={hub.id}>
              {hub.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Select
        value={filters.state || 'all'}
        onValueChange={(state) => onChange({ ...filters, state: state === 'all' ? '' : state })}
      >
        <SelectTrigger>
          <SelectValue placeholder={t('allStates')} />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="all">{t('allStates')}</SelectItem>
          {STATES.map((state) => (
            <SelectItem key={state} value={state}>
              {t(slpStateKey(state))}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
