'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import type { FormQuestion, ProjectForm, ProjectFormInput } from '@/lib/api/endpoints/forms';
import { useCreateForm, useUpdateForm } from '@/services/forms.service';
import { useShell } from '@/context/shellContext';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { uuid } from '@/utils/uuid';

const QUESTION_TYPES = ['text', 'longtext', 'select', 'date'] as const;
const PRIORITIES = ['urgent', 'high', 'medium', 'low'] as const;

function emptyQuestion(): FormQuestion {
  return { id: uuid().slice(0, 8), type: 'text', title: '', required: false };
}

// The form editor: four tabs — the form itself, its questions, the issue a submission
// files, and the design of the public page. Name and email are always asked, so the
// questions tab covers only what comes after them.
export default function FormEditorDialog({
  projectKey,
  form,
  open,
  onOpenChange,
}: {
  projectKey: string;
  form: ProjectForm | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations('forms');
  const { project } = useShell();
  const create = useCreateForm(projectKey);
  const update = useUpdateForm(projectKey);

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [active, setActive] = useState(true);
  const [questions, setQuestions] = useState<FormQuestion[]>([]);
  const [targetColumnId, setTargetColumnId] = useState<number | null>(null);
  const [priority, setPriority] = useState<string>('');
  const [labelIds, setLabelIds] = useState<number[]>([]);
  const [typeId, setTypeId] = useState<number | null>(null);
  const [accent, setAccent] = useState('#6366f1');

  useEffect(() => {
    if (!open) return;
    setName(form?.name ?? '');
    setDescription(form?.description ?? '');
    setActive(form?.active ?? true);
    setQuestions(form?.questions ?? []);
    setTargetColumnId(form?.targetColumnId ?? null);
    setPriority(form?.issueMapping?.priority ?? '');
    setLabelIds(form?.issueMapping?.labelIds ?? []);
    setTypeId(form?.issueMapping?.typeId ?? null);
    setAccent((form?.design as { accent?: string } | undefined)?.accent ?? '#6366f1');
  }, [open, form]);

  const save = async () => {
    const input: ProjectFormInput = {
      name,
      description,
      active,
      questions,
      targetColumnId,
      design: { accent },
      issueMapping: {
        priority: priority || null,
        labelIds,
        typeId,
        fieldValues: form?.issueMapping?.fieldValues ?? [],
      },
    };
    if (form) {
      await update.mutateAsync({ formId: form.id, patch: input });
    } else {
      await create.mutateAsync(input);
    }
    toast.success(t('saved'));
    onOpenChange(false);
  };

  const setQuestion = (index: number, patch: Partial<FormQuestion>) => {
    setQuestions((list) => list.map((q, i) => (i === index ? { ...q, ...patch } : q)));
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{form ? t('editTitle') : t('createTitle')}</DialogTitle>
        </DialogHeader>
        <Tabs defaultValue="form">
          <TabsList>
            <TabsTrigger value="form">{t('tabs.form')}</TabsTrigger>
            <TabsTrigger value="questions">{t('tabs.questions')}</TabsTrigger>
            <TabsTrigger value="issue">{t('tabs.issue')}</TabsTrigger>
            <TabsTrigger value="design">{t('tabs.design')}</TabsTrigger>
          </TabsList>

          <TabsContent value="form" className="space-y-4 pt-4">
            <div className="space-y-2">
              <Label>{t('name')}</Label>
              <Input value={name} onChange={(e) => setName(e.target.value)} />
            </div>
            <div className="space-y-2">
              <Label>{t('description')}</Label>
              <Textarea
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                rows={3}
              />
            </div>
            <div className="flex items-center gap-2">
              <Switch checked={active} onCheckedChange={setActive} />
              <Label>{t('takesRequests')}</Label>
            </div>
          </TabsContent>

          <TabsContent value="questions" className="space-y-3 pt-4">
            <p className="text-sm text-muted-foreground">{t('nameEmailFirst')}</p>
            {questions.map((question, index) => (
              <div key={question.id} className="space-y-2 rounded-lg border p-3">
                <div className="flex items-center gap-2">
                  <Input
                    className="flex-1"
                    placeholder={t('questionTitle')}
                    value={question.title}
                    onChange={(e) => setQuestion(index, { title: e.target.value })}
                  />
                  <Select
                    value={question.type}
                    onValueChange={(type) =>
                      setQuestion(index, {
                        type: type as FormQuestion['type'],
                        options: type === 'select' ? (question.options ?? ['']) : undefined,
                      })
                    }
                  >
                    <SelectTrigger className="w-36">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {QUESTION_TYPES.map((type) => (
                        <SelectItem key={type} value={type}>
                          {t(`questionTypes.${type}`)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={t('removeQuestion')}
                    onClick={() => setQuestions((list) => list.filter((_, i) => i !== index))}
                  >
                    <Trash2 className="size-4" />
                  </Button>
                </div>
                {question.type === 'select' && (
                  <Input
                    placeholder={t('optionsHint')}
                    value={(question.options ?? []).join(', ')}
                    onChange={(e) =>
                      setQuestion(index, {
                        options: e.target.value
                          .split(',')
                          .map((o) => o.trim())
                          .filter(Boolean),
                      })
                    }
                  />
                )}
                <div className="flex items-center gap-2">
                  <Switch
                    checked={question.required}
                    onCheckedChange={(required) => setQuestion(index, { required })}
                  />
                  <Label>{t('required')}</Label>
                </div>
              </div>
            ))}
            <Button
              variant="outline"
              size="sm"
              onClick={() => setQuestions((list) => [...list, emptyQuestion()])}
            >
              <Plus className="size-4" />
              {t('addQuestion')}
            </Button>
          </TabsContent>

          <TabsContent value="issue" className="space-y-4 pt-4">
            <div className="space-y-2">
              <Label>{t('targetColumn')}</Label>
              <Select
                value={targetColumnId != null ? String(targetColumnId) : 'first'}
                onValueChange={(v) => setTargetColumnId(v === 'first' ? null : Number(v))}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="first">{t('firstColumn')}</SelectItem>
                  {(project?.columns ?? []).map((column) => (
                    <SelectItem key={column.id} value={String(column.id)}>
                      {column.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>{t('priority')}</Label>
              <Select
                value={priority || 'none'}
                onValueChange={(v) => setPriority(v === 'none' ? '' : v)}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">{t('noPriority')}</SelectItem>
                  {PRIORITIES.map((p) => (
                    <SelectItem key={p} value={p}>
                      {t(`priorities.${p}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>{t('issueType')}</Label>
              <Select
                value={typeId != null ? String(typeId) : 'default'}
                onValueChange={(v) => setTypeId(v === 'default' ? null : Number(v))}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="default">{t('defaultType')}</SelectItem>
                  {(project?.issueTypes ?? []).map((type) => (
                    <SelectItem key={type.id} value={String(type.id)}>
                      {type.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>{t('labels')}</Label>
              <div className="flex flex-wrap gap-2">
                {(project?.labels ?? []).map((label) => {
                  const on = labelIds.includes(label.id);
                  return (
                    <button
                      key={label.id}
                      type="button"
                      className={`rounded-full border px-2.5 py-1 text-xs ${on ? 'border-primary bg-primary/10' : 'border-border'}`}
                      onClick={() =>
                        setLabelIds((ids) =>
                          on ? ids.filter((id) => id !== label.id) : [...ids, label.id],
                        )
                      }
                    >
                      {label.name}
                    </button>
                  );
                })}
                {(project?.labels ?? []).length === 0 && (
                  <p className="text-sm text-muted-foreground">{t('noLabels')}</p>
                )}
              </div>
            </div>
          </TabsContent>

          <TabsContent value="design" className="space-y-4 pt-4">
            <div className="space-y-2">
              <Label>{t('accent')}</Label>
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  value={accent}
                  onChange={(e) => setAccent(e.target.value)}
                  className="h-9 w-14 cursor-pointer rounded border"
                />
                <span className="text-sm text-muted-foreground" dir="ltr">
                  {accent}
                </span>
              </div>
            </div>
          </TabsContent>
        </Tabs>
        <DialogFooter>
          <Button onClick={save} disabled={!name.trim() || create.isPending || update.isPending}>
            {t('save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
