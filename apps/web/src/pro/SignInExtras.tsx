'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { KeyRound } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { runtimeEnv } from '@/utils/runtimeEnv';

// Workspace single sign-on at the login screen. The person types their work email;
// the api resolves the provider registered for the email's verified domain and
// answers the IdP redirect — no provider, and nothing about which domains have one
// leaks: better-auth answers the same failure either way.
export default function SignInExtras({ pending }: { pending: boolean; email?: string }) {
  const t = useTranslations('forms.sso');
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);

  async function go() {
    setBusy(true);
    try {
      const apiUrl = runtimeEnv().apiUrl.replace(/\/$/, '');
      const response = await fetch(`${apiUrl}/api/auth/sign-in/sso`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          email: email.trim(),
          callbackURL: window.location.origin + '/',
        }),
      });
      if (!response.ok) throw new Error('failed');
      const body = await response.json();
      if (!body.url) throw new Error('failed');
      window.location.href = body.url;
    } catch {
      toast.error(t('signInFailed'));
      setBusy(false);
    }
  }

  return (
    <>
      <Button
        type="button"
        variant="outline"
        className="w-full"
        disabled={pending}
        onClick={() => setOpen(true)}
      >
        <KeyRound className="h-4 w-4" />
        {t('signIn')}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>{t('signInTitle')}</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">{t('signInHint')}</p>
          <form
            className="flex gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              void go();
            }}
          >
            <Input
              type="email"
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="you@company.com"
              dir="ltr"
            />
            <Button type="submit" disabled={busy || email.trim().length === 0}>
              {t('signInGo')}
            </Button>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
