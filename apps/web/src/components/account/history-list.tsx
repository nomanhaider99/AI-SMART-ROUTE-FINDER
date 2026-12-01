'use client';

import type { HistoryItem } from '@trf/shared';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Loading, Notice } from '@/components/notice';
import { Button } from '@/components/ui/button';
import { api, errorMessage } from '@/lib/api';
import {
  ALGORITHM_NAMES,
  formatCost,
  formatCount,
  formatDateTime,
  formatRuntime,
  MODE_NAMES,
  toKarachiLocal,
} from '@/lib/format';
import { tripToQuery } from '@/lib/trip';

const PAGE = 20;

function openHref(item: HistoryItem): string {
  const compare = item.algorithm === 'compare';
  return `/map?${tripToQuery(
    {
      from: item.start,
      to: item.end,
      algorithm: item.algorithm === 'compare' ? 'astar' : item.algorithm,
      mode: item.mode,
      // A departure that has passed is replaced by "leave now".
      departure:
        Date.parse(item.departureTime) > Date.now()
          ? toKarachiLocal(new Date(item.departureTime))
          : null,
    },
    { run: compare ? 'compare' : 'single' },
  )}`;
}

export function HistoryList() {
  const [items, setItems] = useState<HistoryItem[]>([]);
  const [total, setTotal] = useState<number>();
  const [offset, setOffset] = useState(0);
  const [error, setError] = useState<string>();

  useEffect(() => {
    const controller = new AbortController();
    api.history(offset, PAGE, controller.signal).then(
      (response) => {
        setTotal(response.total);
        setItems((current) => {
          const known = new Set(current.map((item) => item.queryId));
          return [...current, ...response.items.filter((item) => !known.has(item.queryId))];
        });
      },
      (failure: unknown) => {
        if (!controller.signal.aborted) setError(errorMessage(failure));
      },
    );
    return () => {
      controller.abort();
    };
  }, [offset]);

  return (
    <>
      {error && <Notice kind="error">{error}</Notice>}
      {total === undefined && !error && <Loading label="Loading your history..." />}
      {total === 0 && (
        <p>
          No searches yet.{' '}
          <Link className="font-semibold text-primary underline" href="/map">
            Find your first route
          </Link>
          .
        </p>
      )}
      <ol className="space-y-3">
        {items.map((item) => (
          <li key={item.queryId} className="rounded-lg border bg-card p-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h2 className="text-lg">
                  {item.algorithm === 'compare'
                    ? 'Compared all algorithms'
                    : `${ALGORITHM_NAMES[item.algorithm]} search`}
                </h2>
                <p className="text-sm text-muted-foreground">
                  {formatDateTime(item.createdAt)}. {MODE_NAMES[item.mode]} route, departing{' '}
                  {formatDateTime(item.departureTime)}.
                </p>
              </div>
              <Button asChild variant="outline" size="lg">
                <Link
                  href={openHref(item)}
                  aria-label={`Open the search from ${formatDateTime(item.createdAt)} on the map`}
                >
                  Open on map
                </Link>
              </Button>
            </div>
            <div className="mt-2 overflow-x-auto">
              <table className="w-full text-sm tabular-nums">
                <thead>
                  <tr className="border-b text-left">
                    <th scope="col">Algorithm</th>
                    <th scope="col" className="text-right">
                      Cost
                    </th>
                    <th scope="col" className="text-right">
                      Nodes
                    </th>
                    <th scope="col" className="text-right">
                      Runtime
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {item.runs.map((run) => (
                    <tr key={run.algorithm}>
                      <th scope="row" className="py-0.5 text-left font-semibold">
                        {ALGORITHM_NAMES[run.algorithm]}
                      </th>
                      <td className="text-right">
                        {run.cost === null ? 'no route' : formatCost(run.cost, item.mode)}
                      </td>
                      <td className="text-right">{formatCount(run.nodesExpanded)}</td>
                      <td className="text-right">{formatRuntime(run.runtimeMs)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </li>
        ))}
      </ol>
      {total !== undefined && items.length < total && (
        <Button
          variant="outline"
          className="mt-4 h-10 w-full"
          onClick={() => {
            setError(undefined);
            setOffset(items.length);
          }}
        >
          Show older searches
        </Button>
      )}
    </>
  );
}
