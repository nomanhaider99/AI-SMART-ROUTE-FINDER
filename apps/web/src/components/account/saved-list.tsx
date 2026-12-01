'use client';

import type { SavedRoute } from '@trf/shared';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Loading, Notice } from '@/components/notice';
import { Button } from '@/components/ui/button';
import { api, errorMessage } from '@/lib/api';
import { ALGORITHM_NAMES, MODE_NAMES } from '@/lib/format';
import { tripToQuery } from '@/lib/trip';

export function SavedList() {
  const [routes, setRoutes] = useState<SavedRoute[]>();
  const [error, setError] = useState<string>();
  /** The route waiting for a second click to confirm deletion. */
  const [confirming, setConfirming] = useState<number>();

  useEffect(() => {
    const controller = new AbortController();
    api.savedRoutes(controller.signal).then(
      (response) => {
        setRoutes(response.savedRoutes);
      },
      (failure: unknown) => {
        if (!controller.signal.aborted) setError(errorMessage(failure));
      },
    );
    return () => {
      controller.abort();
    };
  }, []);

  const remove = (id: number) => {
    setError(undefined);
    api.deleteSavedRoute(id).then(
      () => {
        setRoutes((current) => current?.filter((route) => route.id !== id));
      },
      (failure: unknown) => {
        setError(errorMessage(failure));
      },
    );
  };

  return (
    <>
      {error && <Notice kind="error">{error}</Notice>}
      {!routes && !error && <Loading label="Loading your routes..." />}
      {routes?.length === 0 && (
        <p>
          Nothing saved yet.{' '}
          <Link className="font-semibold text-primary underline" href="/map">
            Find a route
          </Link>{' '}
          and choose “Save route”.
        </p>
      )}
      <ul className="divide-y rounded-lg border bg-card empty:hidden">
        {routes?.map((route) => (
          <li key={route.id} className="flex flex-wrap items-center justify-between gap-3 p-4">
            <div className="min-w-0">
              <h2 className="text-lg break-words">{route.name}</h2>
              <p className="text-sm text-muted-foreground">
                {MODE_NAMES[route.mode]} route with {ALGORITHM_NAMES[route.preferredAlgorithm]}
              </p>
            </div>
            <div className="flex gap-2">
              <Button asChild size="lg">
                <Link
                  href={`/map?${tripToQuery(
                    {
                      from: route.start,
                      to: route.end,
                      algorithm: route.preferredAlgorithm,
                      mode: route.mode,
                      departure: null,
                    },
                    { run: 'single' },
                  )}`}
                  aria-label={`Open ${route.name} on the map`}
                >
                  Open on map
                </Link>
              </Button>
              <Button
                variant={confirming === route.id ? 'destructive' : 'outline'}
                size="lg"
                aria-label={`${confirming === route.id ? 'Confirm deleting' : 'Delete'} ${route.name}`}
                onClick={() => {
                  if (confirming === route.id) remove(route.id);
                  else setConfirming(route.id);
                }}
                onBlur={() => {
                  setConfirming(undefined);
                }}
              >
                {confirming === route.id ? 'Confirm delete' : 'Delete'}
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}
