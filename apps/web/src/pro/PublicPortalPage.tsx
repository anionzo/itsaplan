'use client';

import { useCallback, useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { runtimeEnv } from '@/utils/runtimeEnv';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Card, CardContent } from '@/components/ui/card';

// The public requests portal at /p/portal/<slug>, no account needed: the visitor
// proves their email with a code, then files and follows their own requests. The
// token lives in localStorage keyed by slug; every api call carries it as
// x-portal-token. One component holds the four small views — sign-in, list, new,
// detail — because they share the token and the portal config.
interface PortalRequest {
  id: number;
  issueId: number;
  identifier: string;
  title: string;
  createdAt: string;
}

interface RequestDetail {
  identifier: string;
  title: string;
  comments: { id: number; body: string; author: string; createdAt: string | null }[];
}

export default function PublicPortalPage({ slug }: { slug: string }) {
  const t = useTranslations('forms.portalPublic');
  const api = runtimeEnv().apiUrl.replace(/\/$/, '');
  const [portalName, setPortalName] = useState('');
  const [notFound, setNotFound] = useState(false);
  const [token, setToken] = useState<string | null>(null);
  const [view, setView] = useState<'list' | 'new' | 'detail'>('list');
  const [requests, setRequests] = useState<PortalRequest[]>([]);
  const [detail, setDetail] = useState<RequestDetail | null>(null);
  const [detailIssueId, setDetailIssueId] = useState<number | null>(null);

  // sign-in form state
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [codeSent, setCodeSent] = useState(false);
  const [error, setError] = useState('');

  // new request state
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [reply, setReply] = useState('');

  const storageKey = `portal-token-${slug}`;

  const authFetch = useCallback(
    async (path: string, options: RequestInit = {}, authToken?: string | null) => {
      const res = await fetch(`${api}/p/portal/${slug}${path}`, {
        ...options,
        headers: {
          'content-type': 'application/json',
          ...((authToken ?? token) ? { 'x-portal-token': (authToken ?? token)! } : {}),
          ...(options.headers ?? {}),
        },
      });
      return res;
    },
    [api, slug, token],
  );

  const loadRequests = useCallback(async () => {
    const res = await authFetch('/requests');
    if (res.ok) setRequests(await res.json());
  }, [authFetch]);

  useEffect(() => {
    void (async () => {
      const res = await fetch(`${api}/p/portal/${slug}`);
      if (!res.ok) {
        setNotFound(true);
        return;
      }
      const data = await res.json();
      setPortalName(data.name || slug);
      const stored = localStorage.getItem(storageKey);
      if (stored) {
        const check = await authFetch('/requests', {}, stored);
        if (check.ok) {
          setToken(stored);
          setRequests(await check.json());
        } else {
          localStorage.removeItem(storageKey);
        }
      }
    })();
  }, [api, slug, storageKey, authFetch]);

  async function sendCode(event: React.FormEvent) {
    event.preventDefault();
    await authFetch('/code', { method: 'POST', body: JSON.stringify({ email }) });
    setCodeSent(true);
  }

  async function signIn(event: React.FormEvent) {
    event.preventDefault();
    setError('');
    const res = await authFetch('/session', {
      method: 'POST',
      body: JSON.stringify({ email, code }),
    });
    if (!res.ok) {
      setError(t('wrongCode'));
      return;
    }
    const data = await res.json();
    localStorage.setItem(storageKey, data.token);
    setToken(data.token);
    const check = await authFetch('/requests', {}, data.token);
    if (check.ok) setRequests(await check.json());
  }

  async function openDetail(issueId: number) {
    const res = await authFetch(`/requests/${issueId}`);
    if (res.ok) {
      setDetail(await res.json());
      setDetailIssueId(issueId);
      setView('detail');
    }
  }

  async function fileRequest(event: React.FormEvent) {
    event.preventDefault();
    const res = await authFetch('/requests', {
      method: 'POST',
      body: JSON.stringify({ title, description }),
    });
    if (res.ok) {
      setTitle('');
      setDescription('');
      setView('list');
      await loadRequests();
    }
  }

  async function sendReply(event: React.FormEvent) {
    event.preventDefault();
    const res = await authFetch(`/requests/${detailIssueId}/replies`, {
      method: 'POST',
      body: JSON.stringify({ body: reply }),
    });
    if (res.ok) {
      setReply('');
      await openDetail(detailIssueId!);
    }
  }

  if (notFound) {
    return (
      <div className="mx-auto max-w-md px-4 py-16 text-center text-muted-foreground">
        {t('closed')}
      </div>
    );
  }

  if (!token) {
    return (
      <div className="mx-auto max-w-sm px-4 py-16">
        <h1 className="mb-6 text-center text-xl font-semibold">{portalName}</h1>
        <Card>
          <CardContent className="space-y-4 p-6">
            {!codeSent ? (
              <form onSubmit={(event) => void sendCode(event)} className="space-y-3">
                <p className="text-sm text-muted-foreground">{t('signInHint')}</p>
                <Input
                  type="email"
                  required
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  placeholder="you@example.com"
                  dir="ltr"
                />
                <Button type="submit" className="w-full">
                  {t('sendCode')}
                </Button>
              </form>
            ) : (
              <form onSubmit={(event) => void signIn(event)} className="space-y-3">
                <p className="text-sm text-muted-foreground">{t('codeSentHint', { email })}</p>
                <Input
                  required
                  value={code}
                  onChange={(event) => setCode(event.target.value)}
                  placeholder="000000"
                  dir="ltr"
                  inputMode="numeric"
                />
                {error && <p className="text-sm text-destructive">{error}</p>}
                <Button type="submit" className="w-full">
                  {t('signIn')}
                </Button>
              </form>
            )}
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-2xl px-4 py-10">
      <div className="mb-6 flex items-center justify-between">
        <h1 className="text-xl font-semibold">{portalName}</h1>
        {view === 'list' ? (
          <Button onClick={() => setView('new')}>{t('newRequest')}</Button>
        ) : (
          <Button variant="outline" onClick={() => setView('list')}>
            {t('back')}
          </Button>
        )}
      </div>

      {view === 'list' && (
        <div className="space-y-2">
          {requests.map((row) => (
            <Card
              key={row.id}
              className="cursor-pointer hover:bg-accent/40"
              onClick={() => void openDetail(row.issueId)}
            >
              <CardContent className="flex items-center gap-3 p-4">
                <span className="text-xs text-muted-foreground" dir="ltr">
                  {row.identifier}
                </span>
                <span className="font-medium">{row.title}</span>
              </CardContent>
            </Card>
          ))}
          {requests.length === 0 && <p className="text-sm text-muted-foreground">{t('empty')}</p>}
        </div>
      )}

      {view === 'new' && (
        <Card>
          <CardContent className="p-6">
            <form onSubmit={(event) => void fileRequest(event)} className="space-y-3">
              <Input
                required
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                placeholder={t('titlePlaceholder')}
              />
              <Textarea
                required
                rows={5}
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                placeholder={t('descriptionPlaceholder')}
              />
              <Button type="submit">{t('submit')}</Button>
            </form>
          </CardContent>
        </Card>
      )}

      {view === 'detail' && detail && (
        <div className="space-y-4">
          <div>
            <span className="text-xs text-muted-foreground" dir="ltr">
              {detail.identifier}
            </span>
            <h2 className="text-lg font-medium">{detail.title}</h2>
          </div>
          <div className="space-y-3">
            {detail.comments.map((comment) => (
              <Card key={comment.id}>
                <CardContent className="space-y-1 p-4">
                  <p className="text-xs text-muted-foreground" dir="auto">
                    {comment.author}
                  </p>
                  <p className="text-sm whitespace-pre-wrap" dir="auto">
                    {comment.body}
                  </p>
                </CardContent>
              </Card>
            ))}
          </div>
          <form onSubmit={(event) => void sendReply(event)} className="flex gap-2">
            <Input
              required
              value={reply}
              onChange={(event) => setReply(event.target.value)}
              placeholder={t('replyPlaceholder')}
            />
            <Button type="submit">{t('reply')}</Button>
          </form>
        </div>
      )}
    </div>
  );
}
