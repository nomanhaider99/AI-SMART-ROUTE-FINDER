/** Small road networks and fakes for API tests. */
import { haversineM, type GraphNode } from '@trf/routing-core';
import type { Algorithm } from '@trf/shared';
import type { GraphData } from '../graph/graph-store';
import type { NewRoute, RouteRepository, StoredRun } from '../routing/route-repository';

export const NODES = {
  west: { id: 1, lat: 24.85, lng: 67.0 },
  middle: { id: 2, lat: 24.85, lng: 67.01 },
  east: { id: 3, lat: 24.85, lng: 67.02 },
  /** Has a road out to `west`, but none leading in. */
  exitOnly: { id: 4, lat: 24.9, lng: 67.0 },
} as const satisfies Record<string, GraphNode>;

function road(id: number, from: GraphNode, to: GraphNode): GraphData['edges'][number] {
  return {
    id,
    from: from.id,
    to: to.id,
    lengthM: haversineM(from, to),
    speedLimitKmh: 36,
    geometry: [
      [from.lat, from.lng],
      [to.lat, to.lng],
    ],
  };
}

/** west <-> middle <-> east, plus the one-way road out of `exitOnly`. */
export function lineGraph(): GraphData {
  const { west, middle, east, exitOnly } = NODES;
  return {
    nodes: [west, middle, east, exitOnly],
    edges: [
      road(1, west, middle),
      road(2, middle, west),
      road(3, middle, east),
      road(4, east, middle),
      road(5, exitOnly, west),
    ],
  };
}

export interface MemoryRouteRepository extends RouteRepository {
  saved: NewRoute[];
}

export function memoryRouteRepository(): MemoryRouteRepository {
  const saved: NewRoute[] = [];
  const runsOf = (queryId: number): StoredRun[] => saved[queryId - 1]?.runs ?? [];
  return {
    saved,
    save: (route) => Promise.resolve(saved.push(route)),
    listAlgorithms: (queryId) => Promise.resolve(runsOf(queryId).map((run) => run.algorithm)),
    getExploredOrder: (queryId: number, algorithm: Algorithm) =>
      Promise.resolve(runsOf(queryId).find((run) => run.algorithm === algorithm)?.exploredOrder),
  };
}
