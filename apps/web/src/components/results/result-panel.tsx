'use client';

import type { Algorithm, RouteMode, RouteResult } from '@trf/shared';
import { Play } from 'lucide-react';
import { Notice } from '@/components/notice';
import { Button } from '@/components/ui/button';
import {
  ALGORITHM_NAMES,
  formatClock,
  formatCost,
  formatCount,
  formatDateTime,
  formatDistance,
  formatDuration,
  formatRuntime,
} from '@/lib/format';
import { cn } from '@/lib/utils';
import { MetricBars } from './metric-bars';

export interface RouteRun {
  kind: 'single' | 'compare';
  queryId: number;
  mode: RouteMode;
  departureTime: string;
  trafficSource: 'live' | 'forecast';
  /** The server reused an identical recent search. */
  cached: boolean;
  results: RouteResult[];
}

/** Costs within floating-point error of the cheapest count as optimal. */
export function optimalCost(results: readonly RouteResult[]): number | undefined {
  const costs = results.flatMap((result) => result.cost ?? []);
  return costs.length === 0 ? undefined : Math.min(...costs);
}

const isOptimal = (cost: number | null, best: number | undefined) =>
  cost !== null && best !== undefined && cost - best <= 1e-6 * Math.max(1, best);

function NoRoute({ result }: { result: RouteResult }) {
  return (
    <Notice kind="error">
      {result.stopReason === 'expansion-cap'
        ? `${ALGORITHM_NAMES[result.algorithm]} gave up after expanding ${formatCount(result.nodesExpanded)} nodes, its limit. A route may still exist: try A* or UCS.`
        : 'There is no route between these points. A road closure may be blocking the way.'}
    </Notice>
  );
}

function ComparisonTable({
  run,
  selected,
  onSelect,
}: {
  run: RouteRun;
  selected: Algorithm;
  onSelect: (algorithm: Algorithm) => void;
}) {
  const best = optimalCost(run.results);
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <caption className="sr-only">
          Comparison of the five algorithms. Choose a row to show its route on the map.
        </caption>
        <thead>
          <tr className="border-b text-left">
            <th scope="col" className="py-1.5 pr-2">
              Algorithm
            </th>
            <th scope="col" className="px-2 text-right">
              {run.mode === 'fastest' ? 'Travel time' : 'Length'}
            </th>
            <th scope="col" className="px-2 text-right">
              Nodes
            </th>
            <th scope="col" className="pl-2 text-right">
              Runtime
            </th>
          </tr>
        </thead>
        <tbody className="tabular-nums">
          {run.results.map((result) => (
            <tr
              key={result.algorithm}
              className={cn(
                'border-b last:border-b-0',
                result.algorithm === selected && 'bg-accent',
              )}
            >
              <th scope="row" className="py-1.5 pr-2 text-left">
                <label className="flex cursor-pointer items-center gap-1.5 pl-1">
                  <input
                    type="radio"
                    name="shown-route"
                    checked={result.algorithm === selected}
                    onChange={() => {
                      onSelect(result.algorithm);
                    }}
                  />
                  {ALGORITHM_NAMES[result.algorithm]}
                </label>
              </th>
              <td className="px-2 text-right">
                {result.cost === null ? 'no route' : formatCost(result.cost, run.mode)}
                {isOptimal(result.cost, best) && (
                  <span className="block text-xs font-bold text-success">optimal</span>
                )}
              </td>
              <td className="px-2 text-right">{formatCount(result.nodesExpanded)}</td>
              <td className="pr-1 pl-2 text-right">{formatRuntime(result.runtimeMs)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function ResultPanel({
  run,
  selected,
  onSelect,
  onAnimate,
  animating,
}: {
  run: RouteRun;
  selected: Algorithm;
  onSelect: (algorithm: Algorithm) => void;
  onAnimate: () => void;
  animating: 'loading' | 'open' | undefined;
}) {
  const result = run.results.find((r) => r.algorithm === selected) ?? run.results[0];
  if (!result) return null;

  return (
    <div className="space-y-4" data-testid="results">
      {result.found && result.durationS !== null && result.distanceM !== null ? (
        <div className="road-sign px-5 py-4">
          <p className="text-sm font-semibold">{ALGORITHM_NAMES[result.algorithm]} route</p>
          <p className="mt-1 flex flex-wrap items-baseline gap-x-5">
            <span className="text-4xl font-extrabold" data-testid="duration">
              {formatDuration(result.durationS)}
            </span>
            <span className="text-2xl font-bold" data-testid="distance">
              {formatDistance(result.distanceM)}
            </span>
          </p>
          {result.eta && (
            <p className="mt-1">
              Arrive at <strong data-testid="eta">{formatClock(result.eta)}</strong>, leaving{' '}
              {formatDateTime(run.departureTime)}
            </p>
          )}
          <p className="text-sm opacity-90">
            {run.trafficSource === 'live' ? 'Using live traffic' : 'Using forecast traffic'}
          </p>
        </div>
      ) : (
        <NoRoute result={result} />
      )}

      {run.cached && (
        <p className="text-sm text-muted-foreground">
          Same search as a moment ago, so the saved result and its runtime are shown.
        </p>
      )}

      <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
        {[
          ['Nodes expanded', formatCount(result.nodesExpanded), 'nodes-expanded'],
          ['Search runtime', formatRuntime(result.runtimeMs), 'runtime'],
          ['Largest frontier', formatCount(result.maxFrontier), 'frontier'],
          ['Road segments', formatCount(result.pathEdgeIds.length), 'segments'],
        ].map(([term, value, testId]) => (
          <div key={term} className="border-l-4 border-marking pl-2">
            <dt className="text-muted-foreground">{term}</dt>
            <dd className="text-lg font-bold tabular-nums" data-testid={testId}>
              {value}
            </dd>
          </div>
        ))}
      </dl>

      <Button
        variant="outline"
        className="h-10 w-full font-bold"
        onClick={onAnimate}
        disabled={animating !== undefined}
      >
        <Play aria-hidden />
        {animating === 'loading'
          ? 'Loading the search...'
          : `Animate the ${ALGORITHM_NAMES[result.algorithm]} search`}
      </Button>

      {run.kind === 'compare' && (
        <section aria-label="Algorithm comparison" className="space-y-4">
          <h3 className="text-lg">All five algorithms</h3>
          <ComparisonTable run={run} selected={selected} onSelect={onSelect} />
          <MetricBars
            title="Nodes expanded (less searching is better)"
            rows={run.results.map((r) => ({ algorithm: r.algorithm, value: r.nodesExpanded }))}
            format={formatCount}
            selected={selected}
          />
          <MetricBars
            title="Search runtime"
            rows={run.results.map((r) => ({ algorithm: r.algorithm, value: r.runtimeMs }))}
            format={formatRuntime}
            selected={selected}
          />
          <MetricBars
            title={run.mode === 'fastest' ? 'Cost: travel time' : 'Cost: route length'}
            rows={run.results.map((r) => ({ algorithm: r.algorithm, value: r.cost }))}
            format={(value) => formatCost(value, run.mode)}
            selected={selected}
          />
          <p className="text-xs text-muted-foreground">
            Runtimes are single measurements on the server and vary from run to run.
          </p>
        </section>
      )}
    </div>
  );
}
