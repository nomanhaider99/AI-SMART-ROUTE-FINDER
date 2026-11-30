/** Small road networks for API tests. */
import { haversineM, type GraphNode } from '@trf/routing-core';
import type { RoadType } from '@trf/shared';
import type { GraphData } from '../graph/graph-store';

export const NODES = {
  west: { id: 1, lat: 24.85, lng: 67.0 },
  middle: { id: 2, lat: 24.85, lng: 67.01 },
  east: { id: 3, lat: 24.85, lng: 67.02 },
  /** Has a road out to `west`, but none leading in. */
  exitOnly: { id: 4, lat: 24.9, lng: 67.0 },
} as const satisfies Record<string, GraphNode>;

interface RoadOptions {
  roadType?: RoadType;
  speedLimitKmh?: number;
  name?: string;
  oneWay?: boolean;
}

function road(
  id: number,
  from: GraphNode,
  to: GraphNode,
  { roadType = 'residential', speedLimitKmh = 36, name, oneWay = false }: RoadOptions = {},
): GraphData['edges'][number] {
  return {
    id,
    from: from.id,
    to: to.id,
    lengthM: haversineM(from, to),
    speedLimitKmh,
    roadType,
    name: name ?? null,
    oneWay,
    geometry: [
      [from.lat, from.lng],
      [to.lat, to.lng],
    ],
  };
}

/** Both directions of a two-way road, with ids `id` and `id + 1`. */
const twoWay = (id: number, a: GraphNode, b: GraphNode, options?: RoadOptions) => [
  road(id, a, b, options),
  road(id + 1, b, a, options),
];

/** west <-> middle <-> east, plus the one-way road out of `exitOnly`. */
export function lineGraph(): GraphData {
  const { west, middle, east, exitOnly } = NODES;
  return {
    nodes: [west, middle, east, exitOnly],
    edges: [
      ...twoWay(1, west, middle),
      ...twoWay(3, middle, east),
      road(5, exitOnly, west, { oneWay: true }),
    ],
  };
}

/** Two ways across central Karachi, between `a` and `b`. */
export const CITY = {
  a: { id: 1, lat: 24.8556, lng: 67.0126 },
  /** On the main road, at the busiest point of the city centre. */
  centre: { id: 2, lat: 24.8556, lng: 67.0226 },
  b: { id: 3, lat: 24.8556, lng: 67.0326 },
  /** On the back street, north of the centre. */
  north: { id: 4, lat: 24.8616, lng: 67.0226 },
} as const satisfies Record<string, GraphNode>;

/**
 * A fast main road through the centre (edges 1-4), and a back street (edges 5-8)
 * that is about 20% longer and slower. When empty, the main road wins; when the
 * centre is congested, the back street does.
 */
export function cityGraph(): GraphData {
  const { a, centre, b, north } = CITY;
  const main = { roadType: 'primary', speedLimitKmh: 60, name: 'Main Road' } as const;
  const back = { roadType: 'residential', speedLimitKmh: 40, name: 'Back Street' } as const;
  return {
    nodes: [a, centre, b, north],
    edges: [
      ...twoWay(1, a, centre, main),
      ...twoWay(3, centre, b, main),
      ...twoWay(5, a, north, back),
      ...twoWay(7, north, b, back),
    ],
  };
}
