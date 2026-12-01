'use client';

import type { SnappedPoint } from '@trf/shared';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { Loading, Notice } from '@/components/notice';
import { api, errorMessage } from '@/lib/api';
import { karachiToIso } from '@/lib/format';
import { recallTrip } from '@/lib/last-trip';
import { parseTrip } from '@/lib/trip';
import { ProblemFormulation } from './problem-formulation';

const noSubscription = () => () => undefined;

export function ProblemPage() {
  const params = useSearchParams();
  // Session storage exists only in the browser, so the server renders without it.
  const remembered = useSyncExternalStore(
    noSubscription,
    () => JSON.stringify(recallTrip() ?? null),
    () => 'null',
  );
  const last = JSON.parse(remembered) as ReturnType<typeof recallTrip> | null;

  const query = params.toString() || (last?.query ?? '');
  const [points, setPoints] = useState<{
    query: string;
    start?: SnappedPoint;
    end?: SnappedPoint;
    error?: string;
  }>();

  useEffect(() => {
    const trip = parseTrip(new URLSearchParams(query));
    const controller = new AbortController();
    Promise.all([
      trip.from ? api.nearest(trip.from, controller.signal) : undefined,
      trip.to ? api.nearest(trip.to, controller.signal) : undefined,
    ]).then(
      ([start, end]) => {
        setPoints({ query, ...(start ? { start } : {}), ...(end ? { end } : {}) });
      },
      (error: unknown) => {
        if (!controller.signal.aborted) setPoints({ query, error: errorMessage(error) });
      },
    );
    return () => {
      controller.abort();
    };
  }, [query]);

  const trip = parseTrip(new URLSearchParams(query));
  const current = points?.query === query ? points : undefined;
  const hasTrip = Boolean(trip.from ?? trip.to);
  // The remembered solution only applies to the trip it was found for.
  const solution = last?.query === query ? last.solution : undefined;

  return (
    <>
      <p className="mt-2">
        {hasTrip ? 'The right-hand column shows your current trip. ' : 'No trip chosen yet. '}
        <Link
          className="font-semibold text-primary underline"
          href={query ? `/map?${query}` : '/map'}
        >
          {hasTrip ? 'Back to this trip on the map' : 'Choose two points on the map'}
        </Link>{' '}
        {hasTrip ? '' : 'to fill in the live values.'}
      </p>
      {current?.error && (
        <Notice kind="error" className="mt-3">
          {current.error}
        </Notice>
      )}
      {hasTrip && !current && <Loading label="Loading your trip..." />}
      <div className="mt-4 rounded-lg border bg-card px-4">
        <ProblemFormulation
          wide
          problem={{
            start: current?.start,
            end: current?.end,
            mode: trip.mode,
            departureTime: trip.departure ? karachiToIso(trip.departure) : undefined,
            solution,
          }}
        />
      </div>
    </>
  );
}
