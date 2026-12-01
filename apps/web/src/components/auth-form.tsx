'use client';

import { MIN_PASSWORD_LENGTH } from '@trf/shared';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { errorMessage } from '@/lib/api';
import { safeNextPath } from '@/lib/trip';
import { useAuth } from './auth-context';
import { Notice } from './notice';

const COPY = {
  login: {
    title: 'Log in',
    submit: 'Log in',
    busy: 'Logging in...',
    other: { text: 'New here?', link: 'Create an account', href: '/register' },
  },
  register: {
    title: 'Create your account',
    submit: 'Create account',
    busy: 'Creating account...',
    other: { text: 'Already registered?', link: 'Log in', href: '/login' },
  },
} as const;

export function AuthForm({ kind }: { kind: keyof typeof COPY }) {
  const auth = useAuth();
  const router = useRouter();
  const next = safeNextPath(useSearchParams().get('next'));
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const copy = COPY[kind];

  async function submit(form: FormData) {
    const email = form.get('email');
    const password = form.get('password');
    if (typeof email !== 'string' || typeof password !== 'string') return;
    setBusy(true);
    setError(undefined);
    try {
      await auth[kind](email, password);
      router.push(next);
    } catch (failure) {
      setError(errorMessage(failure));
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto w-full max-w-sm px-4 py-12">
      <h1 className="text-3xl">{copy.title}</h1>
      <p className="mt-2 text-muted-foreground">
        With an account you can save routes, see your history and report road closures.
      </p>
      <form
        className="mt-6 space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          void submit(new FormData(event.currentTarget));
        }}
      >
        <div className="space-y-1.5">
          <Label htmlFor="email" className="font-semibold">
            Email
          </Label>
          <Input
            id="email"
            name="email"
            type="email"
            autoComplete="email"
            required
            className="h-10 bg-card"
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="password" className="font-semibold">
            Password
          </Label>
          <Input
            id="password"
            name="password"
            type="password"
            required
            minLength={kind === 'register' ? MIN_PASSWORD_LENGTH : 1}
            maxLength={128}
            autoComplete={kind === 'register' ? 'new-password' : 'current-password'}
            aria-describedby={kind === 'register' ? 'password-hint' : undefined}
            className="h-10 bg-card"
          />
          {kind === 'register' && (
            <p id="password-hint" className="text-sm text-muted-foreground">
              At least {MIN_PASSWORD_LENGTH} characters.
            </p>
          )}
        </div>
        {error && <Notice kind="error">{error}</Notice>}
        <Button type="submit" size="lg" className="h-10 w-full" disabled={busy}>
          {busy ? copy.busy : copy.submit}
        </Button>
      </form>
      <p className="mt-4 text-sm">
        {copy.other.text}{' '}
        <Link
          className="font-semibold text-primary underline underline-offset-4"
          href={`${copy.other.href}?next=${encodeURIComponent(next)}`}
        >
          {copy.other.link}
        </Link>
      </p>
    </div>
  );
}
