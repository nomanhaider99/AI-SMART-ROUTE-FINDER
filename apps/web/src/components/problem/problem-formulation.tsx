'use client';

/** The table of PLAN.md section 1A, with the current trip's actual values. */
import { haversineM, kmhToMs } from '@trf/routing-core';
import {
  PROBLEM_ELEMENTS,
  type Algorithm,
  type NodeActionsResponse,
  type ProblemElementKey,
  type RouteMode,
  type SnappedPoint,
} from '@trf/shared';
import { useEffect, useState, type ReactNode } from 'react';
import { api, errorMessage } from '@/lib/api';
import {
  ALGORITHM_NAMES,
  formatCost,
  formatCount,
  formatDateTime,
  formatDistance,
  formatDuration,
} from '@/lib/format';
import { cn } from '@/lib/utils';

export interface Solution {
  algorithm: Algorithm;
  found: boolean;
  cost: number | null;
  edges: number;
}

export interface LiveProblem {
  start: SnappedPoint | undefined;
  end: SnappedPoint | undefined;
  mode: RouteMode;
  /** ISO departure time, or undefined for "now". */
  departureTime: string | undefined;
  solution: Solution | undefined;
  /** Changes when incidents change, so actions are fetched again. */
  version?: number;
}

function useGraphFacts({ start, departureTime, version }: LiveProblem) {
  const [nodeCount, setNodeCount] = useState<number>();
  const [actions, setActions] = useState<{
    key: string;
    data?: NodeActionsResponse;
    error?: string;
  }>();

  useEffect(() => {
    const controller = new AbortController();
    api.bounds(controller.signal).then(
      (bounds) => {
        setNodeCount(bounds.nodeCount);
      },
      () => undefined,
    );
    return () => {
      controller.abort();
    };
  }, []);

  const nodeId = start?.nodeId;
  const key = `${nodeId}|${departureTime}|${version}`;
  useEffect(() => {
    if (nodeId === undefined) return;
    const controller = new AbortController();
    api.nodeActions(nodeId, departureTime, controller.signal).then(
      (data) => {
        setActions({ key, data });
      },
      (error: unknown) => {
        if (!controller.signal.aborted) setActions({ key, error: errorMessage(error) });
      },
    );
    return () => {
      controller.abort();
    };
  }, [nodeId, departureTime, key]);

  // Results for an earlier node or time are not shown.
  return { nodeCount, actions: actions?.key === key ? actions : undefined };
}

const Value = ({ children }: { children: ReactNode }) => <strong>{children}</strong>;
const Waiting = ({ children }: { children: ReactNode }) => (
  <span className="text-muted-foreground">{children}</span>
);

function liveValues(
  problem: LiveProblem,
  facts: ReturnType<typeof useGraphFacts>,
): Record<ProblemElementKey, ReactNode> {
  const { start, end, mode, departureTime, solution } = problem;
  const { nodeCount, actions } = facts;
  const noStart = <Waiting>Choose a start point.</Waiting>;
  const maxSpeed = actions?.data?.maxSpeedKmh;

  const straightM = start && end ? haversineM(start, end) : undefined;
  const hStart =
    straightM === undefined
      ? undefined
      : mode === 'shortest'
        ? straightM
        : maxSpeed === undefined
          ? undefined
          : straightM / kmhToMs(maxSpeed);

  const first = actions?.data?.actions.find((action) => !action.closed);
  const optimalRun = solution?.algorithm === 'astar' || solution?.algorithm === 'ucs';

  return {
    initialState: start ? (
      <>
        <Value>Node {start.nodeId}</Value> at {start.lat.toFixed(5)}, {start.lng.toFixed(5)}
      </>
    ) : (
      noStart
    ),
    stateSpace:
      nodeCount === undefined ? (
        <Waiting>Counting nodes...</Waiting>
      ) : (
        <>
          <Value>{formatCount(nodeCount)} nodes</Value> in this graph
        </>
      ),
    actions: !start ? (
      noStart
    ) : actions?.error ? (
      <Waiting>{actions.error}</Waiting>
    ) : actions?.data ? (
      <>
        <Value>
          <span data-testid="action-count">{actions.data.availableCount}</span>{' '}
          {actions.data.availableCount === 1 ? 'action' : 'actions'} at the start node
        </Value>
        <ul className="mt-1 list-disc pl-5">
          {actions.data.actions.map((action) => (
            <li key={action.edgeId} className={cn(action.closed && 'line-through')}>
              Edge {action.edgeId}: {action.roadName ?? 'unnamed road'} to node {action.toNodeId} (
              {formatDistance(action.lengthM)}){action.closed ? ', closed' : ''}
            </li>
          ))}
        </ul>
      </>
    ) : (
      <Waiting>Loading actions...</Waiting>
    ),
    transition: first ? (
      <>
        For example, taking edge {first.edgeId} moves you from node {start?.nodeId} to node{' '}
        {first.toNodeId}
      </>
    ) : (
      <Waiting>Shown once a start point has an open action.</Waiting>
    ),
    goalTest: end ? (
      <>
        <Value>node == {end.nodeId}</Value>
      </>
    ) : (
      <Waiting>Choose a destination.</Waiting>
    ),
    pathCost:
      mode === 'fastest' ? (
        <>
          <Value>Fastest mode: seconds.</Value> Traffic and incidents for{' '}
          {departureTime ? formatDateTime(departureTime) : 'now'}
        </>
      ) : (
        <>
          <Value>Shortest mode: metres.</Value> Closed edges are still excluded
        </>
      ),
    heuristic: (
      <>
        <Value>
          {mode === 'fastest'
            ? `Straight-line distance / ${maxSpeed === undefined ? 'max network speed' : `${maxSpeed} km/h (${kmhToMs(maxSpeed).toFixed(1)} m/s)`}`
            : 'Straight-line (haversine) distance'}
        </Value>
        {hStart !== undefined && (
          <span className="block">
            h(start) = <span data-testid="h-start">{formatCost(hStart, mode)}</span>
            {mode === 'fastest' && straightM !== undefined
              ? ` (${formatDistance(straightM)} in a straight line)`
              : ''}
          </span>
        )}
      </>
    ),
    solution: !solution ? (
      <Waiting>Find a route to see the solution.</Waiting>
    ) : !solution.found || solution.cost === null ? (
      <>No path found by {ALGORITHM_NAMES[solution.algorithm]}</>
    ) : (
      <>
        <Value>
          {ALGORITHM_NAMES[solution.algorithm]}: {formatCount(solution.edges)} edges, cost{' '}
          {mode === 'fastest' ? formatDuration(solution.cost) : formatDistance(solution.cost)}
        </Value>
        {optimalRun ? ' (optimal)' : ' (not guaranteed optimal)'}
        {optimalRun && hStart !== undefined && hStart <= solution.cost + 1e-6 && (
          <span className="block">
            h(start) is no more than the true cost, as an admissible heuristic requires.
          </span>
        )}
      </>
    ),
  };
}

export function ProblemFormulation({ problem, wide }: { problem: LiveProblem; wide?: boolean }) {
  const values = liveValues(problem, useGraphFacts(problem));
  return (
    <dl className="divide-y" data-testid="problem-formulation">
      {PROBLEM_ELEMENTS.map(({ key, element, definition }) => (
        <div
          key={key}
          className={cn('py-3', wide && 'md:grid md:grid-cols-[10rem_1fr_1fr] md:gap-5')}
        >
          <dt className="font-extrabold">{element}</dt>
          <dd className={cn('mt-0.5 text-sm', wide && 'md:mt-0')}>{definition}</dd>
          <dd
            className={cn(
              'mt-1.5 border-l-4 border-marking pl-2 text-sm break-words',
              wide && 'md:mt-0',
            )}
          >
            <span className="sr-only">In this trip: </span>
            {values[key]}
          </dd>
        </div>
      ))}
    </dl>
  );
}
