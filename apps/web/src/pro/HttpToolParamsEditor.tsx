'use client';

import { useTranslations } from 'next-intl';
import { Plus, Trash2 } from 'lucide-react';
import type { HttpToolParam } from '@/lib/api/endpoints/agentTools';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

// The parameters table of the HTTP tool editor: each parameter is the model's to fill
// or fixed to a value merged into every call, which the model never sees.
export default function HttpToolParamsEditor({
  params,
  onChange,
}: {
  params: HttpToolParam[];
  onChange: (params: HttpToolParam[]) => void;
}) {
  const t = useTranslations('teams.tools.ownToolEditor');

  function update(index: number, patch: Partial<HttpToolParam>) {
    onChange(params.map((param, i) => (i === index ? { ...param, ...patch } : param)));
  }

  return (
    <div className="flex flex-col gap-2">
      {params.map((param, index) => (
        <div key={index} className="flex items-center gap-2">
          <Input
            value={param.name}
            onChange={(event) => update(index, { name: event.target.value })}
            placeholder={t('paramName')}
            className="w-36"
            aria-label={t('paramName')}
          />
          <Select
            value={param.location}
            onValueChange={(value) =>
              update(index, { location: value as HttpToolParam['location'] })
            }
          >
            <SelectTrigger className="w-28" aria-label={t('paramLocation')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {(['query', 'body', 'path'] as const).map((location) => (
                <SelectItem key={location} value={location}>
                  {t(`locations.${location}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select
            value={param.fixed ? 'fixed' : 'agent'}
            onValueChange={(value) => update(index, { fixed: value === 'fixed', value: undefined })}
          >
            <SelectTrigger className="w-32" aria-label={t('paramFill')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="agent">{t('fillAgent')}</SelectItem>
              <SelectItem value="fixed">{t('fillFixed')}</SelectItem>
            </SelectContent>
          </Select>
          {param.fixed ? (
            <Input
              value={param.value ?? ''}
              onChange={(event) => update(index, { value: event.target.value })}
              placeholder={t('paramValue')}
              className="flex-1"
              aria-label={t('paramValue')}
            />
          ) : (
            <span className="flex-1" />
          )}
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={() => onChange(params.filter((_, i) => i !== index))}
            aria-label={t('removeParam')}
          >
            <Trash2 className="size-4" />
          </Button>
        </div>
      ))}
      <div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => onChange([...params, { name: '', location: 'query', fixed: false }])}
        >
          <Plus className="size-4" />
          {t('addParam')}
        </Button>
      </div>
    </div>
  );
}
