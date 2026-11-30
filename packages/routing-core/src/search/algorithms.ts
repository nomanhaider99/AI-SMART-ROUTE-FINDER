import { createHeuristic } from '../heuristic';
import { runSearch } from './engine';
import { priorityFrontier, queueFrontier, stackFrontier } from './frontiers';
import type { AlgorithmName, SearchAlgorithm } from './types';

/** Uninformed. Fewest road segments, ignoring their cost. */
export const bfs: SearchAlgorithm = (graph, startId, goalId, options) =>
  runSearch(graph, startId, goalId, options, queueFrontier);

/** Uninformed. Follows one branch as far as it can; not optimal. */
export const dfs: SearchAlgorithm = (graph, startId, goalId, options) =>
  runSearch(graph, startId, goalId, options, stackFrontier);

/** Uniform-cost search (Dijkstra): expands by g(n). Optimal. */
export const ucs: SearchAlgorithm = (graph, startId, goalId, options) =>
  runSearch(graph, startId, goalId, options, () =>
    priorityFrontier({ priority: (entry) => entry.g, improvePaths: true }),
  );

/** Greedy best-first: expands by h(n) alone. Fast, not optimal. */
export const greedy: SearchAlgorithm = (graph, startId, goalId, options) =>
  runSearch(graph, startId, goalId, options, (goalIndex) => {
    const h = createHeuristic(graph, goalIndex, options.mode);
    return priorityFrontier({ priority: (entry) => h(entry.index), improvePaths: false });
  });

/**
 * A*: expands by f(n) = g(n) + h(n). Optimal because h is consistent.
 * Equal f values prefer the node nearer the goal (smaller h).
 */
export const astar: SearchAlgorithm = (graph, startId, goalId, options) =>
  runSearch(graph, startId, goalId, options, (goalIndex) => {
    const h = createHeuristic(graph, goalIndex, options.mode);
    return priorityFrontier({
      priority: (entry) => entry.g + h(entry.index),
      tieBreak: (entry) => h(entry.index),
      improvePaths: true,
    });
  });

export const SEARCH_ALGORITHMS: Readonly<Record<AlgorithmName, SearchAlgorithm>> = {
  bfs,
  dfs,
  ucs,
  greedy,
  astar,
};
