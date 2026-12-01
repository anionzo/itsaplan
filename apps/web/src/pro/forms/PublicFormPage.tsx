'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import type { FormQuestion } from '@/lib/api/endpoints/forms';
import { submitPublicForm } from '@/lib/api/endpoints/forms';
import { usePublicFormQuery } from '@/services/forms.service';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

// The public form anyone with the link answers: name and email first, always, then the
// configured questions. A successful submit files the issue and thanks the sender;
// nothing of the project is ever shown.
export default function PublicFormPage({ slug }: { slug: string }) {
  const t = useTranslations('forms');
  const query = usePublicFormQuery(slug);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [answers, setAnswers] = useState<Record<string, unknown>>({});
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [pending, setPending] = useState(false);

  if (query.isLoading) {
    return <div className="mx-auto max-w-xl px-4 py-16 text-sm text-muted-foreground">…</div>;
  }
  if (query.error || !query.data) {
    return (
      <div className="mx-auto max-w-xl px-4 py-16 text-center">
        <h1 className="text-lg font-semibold">{t('notFound')}</h1>
      </div>
    );
  }
  const form = query.data;
  const accent = (form.design as { accent?: string })?.accent ?? '#6366f1';

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    setPending(true);
    try {
      await submitPublicForm(slug, { name, email, answers });
      setDone(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('submitFailed'));
    } finally {
      setPending(false);
    }
  };

  if (done) {
    return (
      <div className="mx-auto max-w-xl px-4 py-16 text-center">
        <h1 className="text-lg font-semibold">{t('thankYou')}</h1>
        <p className="mt-2 text-sm text-muted-foreground">{t('thankYouDetail')}</p>
      </div>
    );
  }

  const field = (question: FormQuestion) => {
    const value = (answers[question.id] as string) ?? '';
    const setValue = (next: string) => setAnswers((all) => ({ ...all, [question.id]: next }));
    if (question.type === 'longtext') {
      return (
        <Textarea
          value={value}
          onChange={(e) => setValue(e.target.value)}
          rows={4}
          required={question.required}
        />
      );
    }
    if (question.type === 'select') {
      return (
        <Select value={value} onValueChange={setValue}>
          <SelectTrigger>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {(question.options ?? []).map((option) => (
              <SelectItem key={option} value={option}>
                {option}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      );
    }
    if (question.type === 'date') {
      return (
        <Input
          type="date"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          required={question.required}
        />
      );
    }
    return (
      <Input
        value={value}
        onChange={(e) => setValue(e.target.value)}
        required={question.required}
      />
    );
  };

  return (
    <div className="mx-auto max-w-xl px-4 py-10">
      <div className="rounded-xl border bg-card p-6 shadow-sm">
        <div className="mb-6 h-1.5 rounded-full" style={{ background: accent }} />
        <h1 className="text-xl font-semibold">{form.name}</h1>
        {form.description && (
          <p className="mt-2 text-sm text-muted-foreground" dir="auto">
            {form.description}
          </p>
        )}
        <form onSubmit={submit} className="mt-6 space-y-4">
          <div className="space-y-2">
            <Label>
              {t('yourName')} <span className="text-destructive">*</span>
            </Label>
            <Input value={name} onChange={(e) => setName(e.target.value)} required />
          </div>
          <div className="space-y-2">
            <Label>
              {t('email')} <span className="text-destructive">*</span>
            </Label>
            <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
          </div>
          {form.questions.map((question) => (
            <div key={question.id} className="space-y-2">
              <Label>
                {question.title} {question.required && <span className="text-destructive">*</span>}
              </Label>
              {field(question)}
            </div>
          ))}
          {error && <p className="text-sm text-destructive">{error}</p>}
          <Button
            type="submit"
            className="w-full"
            disabled={pending}
            style={{ background: accent }}
          >
            {t('submit')}
          </Button>
        </form>
      </div>
    </div>
  );
}
