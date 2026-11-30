/**
 * h(n) of PLAN.md section 1A.
 *
 * Time mode: straight-line distance to the goal / fastest speed on the network.
 * Distance mode: straight-line distance to the goal.
 *
 * It is consistent, h(u) <= cost(u, v) + h(v), because (1) no edge is shorter
 * than the straight line between its ends (enforced by createGraph), (2) no edge
 * is faster than maxSpeedKmh, and (3) no multiplier is below 1.0 (enforced by
 * travelTimeS). Together with the triangle inequality for haversine distance,
 * this lets A* use a closed set and still return an optimal path.
 */
import { kmhToMs, type RouteMode } from './cost';
import { haversineM } from './geo';
import type { Graph } from './graph';

/** Estimated remaining cost from the node at `index` to the goal. */
export type Heuristic = (index: number) => number;

export function createHeuristic(graph: Graph, goalIndex: number, mode: RouteMode): Heuristic {
  const goal = graph.nodeAt(goalIndex);
  if (mode === 'shortest') {
    return (index) => haversineM(graph.nodeAt(index), goal);
  }
  const maxSpeedMs = kmhToMs(graph.maxSpeedKmh);
  // A graph without edges has no speed; 0 is trivially admissible.
  if (maxSpeedMs <= 0) return () => 0;
  return (index) => haversineM(graph.nodeAt(index), goal) / maxSpeedMs;
}
