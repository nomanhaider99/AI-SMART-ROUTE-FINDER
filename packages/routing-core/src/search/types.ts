import type { ConditionLookup, RouteMode } from '../cost';
import type { EdgeId, Graph, NodeId } from '../graph';

export type AlgorithmName = 'bfs' | 'dfs' | 'ucs' | 'greedy' | 'astar';

export type StopReason = 'goal' | 'unreachable' | 'expansion-cap';

export interface SearchOptions {
  readonly mode: RouteMode;
  /** Traffic and closures. Held fixed for the whole search. */
  readonly conditions?: ConditionLookup;
  /** Give up after expanding this many nodes. Unlimited by default. */
  readonly maxExpansions?: number;
  /** Millisecond clock for `runtimeMs`. Pass a high-resolution clock for real timings. */
  readonly clock?: () => number;
}

export interface SearchResult {
  found: boolean;
  stopReason: StopReason;
  /** Nodes from start to goal; empty if no path was found. */
  path: NodeId[];
  /** The solution as a sequence of actions (edges), per section 1A. */
  pathEdgeIds: EdgeId[];
  /** Seconds ("fastest") or metres ("shortest"); Infinity if no path was found. */
  cost: number;
  /** Infinity if no path was found. */
  distanceM: number;
  /** Nodes taken from the frontier and goal-tested, including the goal itself. */
  nodesExpanded: number;
  /** Largest number of distinct, not yet expanded nodes waiting in the frontier. */
  maxFrontier: number;
  runtimeMs: number;
  /** Expanded nodes in order, for the search animation. */
  exploredOrder: NodeId[];
}

export type SearchAlgorithm = (
  graph: Graph,
  startId: NodeId,
  goalId: NodeId,
  options: SearchOptions,
) => SearchResult;
