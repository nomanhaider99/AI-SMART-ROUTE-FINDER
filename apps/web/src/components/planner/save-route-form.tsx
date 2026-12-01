'use client';

import type { Algorithm, LatLngInput, RouteMode } from '@trf/shared';
import { Bookmark } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { useAuth } from '@/components/auth-context';
import { Notice } from '@/components/notice';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { api, errorMessage } from '@/lib/api';

export function SaveRouteForm({
  start,
  end,
  algorithm,
  mode,
  suggestedName,
  loginHref,
}: {
  start: LatLngInput;
  end: LatLngInput;
  algorithm: Algorithm;
  mode: RouteMode;
  suggestedName: string;
  loginHref: string;
}) {
  const { user } = useAuth();
  const [name, setName] = useState<string>();
  const [state, setState] = useState<{
    kind: 'idle' | 'saving' | 'saved' | 'error';
    text?: string;
  }>({ kind: 'idle' });

  if (!user) {
    return (
      <p className="text-sm">
        <Link className="font-semibold text-primary underline" href={loginHref}>
          Log in
        </Link>{' '}
        to save this route.
      </p>
    );
  }

  const value = name ?? suggestedName.slice(0, 80);
  return (
    <form
      className="space-y-2"
      onSubmit={(event) => {
        event.preventDefault();
        setState({ kind: 'saving' });
        api
          .saveRoute({
            name: value,
            start: { lat: start.lat, lng: start.lng },
            end: { lat: end.lat, lng: end.lng },
            preferredAlgorithm: algorithm,
            mode,
          })
          .then(
            () => {
              setState({ kind: 'saved' });
            },
            (error: unknown) => {
              setState({ kind: 'error', text: errorMessage(error) });
            },
          );
      }}
    >
      <Label htmlFor="route-name" className="font-semibold">
        Save this route as
      </Label>
      <div className="flex gap-2">
        <Input
          id="route-name"
          className="h-10 bg-card"
          value={value}
          maxLength={80}
          required
          onChange={(event) => {
            setName(event.target.value);
            setState({ kind: 'idle' });
          }}
        />
        <Button type="submit" className="h-10 font-bold" disabled={state.kind === 'saving'}>
          <Bookmark aria-hidden />
          {state.kind === 'saving' ? 'Saving...' : 'Save route'}
        </Button>
      </div>
      {state.kind === 'saved' && (
        <Notice kind="success">
          Route saved.{' '}
          <Link className="font-semibold underline" href="/saved">
            See your saved routes
          </Link>
        </Notice>
      )}
      {state.kind === 'error' && <Notice kind="error">{state.text}</Notice>}
    </form>
  );
}
