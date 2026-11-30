/**
 * Turns raw OSM data into the routing graph. Pure: no network or database.
 *
 * 1. Split drivable ways into node-to-node segments inside the bounding box.
 * 2. Keep the largest strongly connected component, so every node can reach
 *    every other one and a map click never snaps to an isolated road.
 * 3. Merge shape-only points into edge geometry (PLAN.md sections 1A and 4).
 * 4. Emit directed edges: two per two-way road.
 */
import { polylineLengthM } from '@trf/routing-core';
import type { RoadType } from '@trf/shared';
import { contains, type BoundingBox } from './bbox';
import { largestStronglyConnectedComponent } from './components';
import type { OverpassElement, OverpassNode, OverpassWay } from './overpass';
import { classifyWay, DEFAULT_SPEED_KMH } from './road-rules';

export interface GraphNode {
  osmId: number;
  lat: number;
  lng: number;
}

export interface GraphEdge {
  fromOsmId: number;
  toOsmId: number;
  lengthM: number;
  roadType: RoadType;
  speedLimitKmh: number;
  name: string | null;
  oneWay: boolean;
  /** [lat, lng] pairs from the start node to the end node. */
  geometry: [number, number][];
}

export interface BuildStats {
  drivableWays: number;
  segments: number;
  segmentsOutsideLargestComponent: number;
  shapePointsMerged: number;
  loopsDropped: number;
}

export interface RoadGraph {
  nodes: GraphNode[];
  edges: GraphEdge[];
  stats: BuildStats;
}

/** One straight piece of road. If `oneWay`, it can only be driven from `a` to `b`. */
interface Segment {
  a: number;
  b: number;
  oneWay: boolean;
  roadType: RoadType;
  name: string | null;
}

/** Used when two distinct OSM nodes share coordinates; edge lengths must be positive. */
const MIN_EDGE_LENGTH_M = 0.01;

const otherEnd = (segment: Segment, node: number): number =>
  segment.a === node ? segment.b : segment.a;

function toSegments(
  ways: readonly OverpassWay[],
  points: ReadonlyMap<number, OverpassNode>,
  bbox: BoundingBox,
): { segments: Segment[]; drivableWays: number } {
  const inside = (id: number): boolean => {
    const node = points.get(id);
    return node !== undefined && contains(bbox, { lat: node.lat, lng: node.lon });
  };

  const segments = new Map<string, Segment>();
  let drivableWays = 0;

  for (const way of ways) {
    const road = classifyWay(way.tags);
    if (!road) continue;
    drivableWays++;
    const ids = road.direction === 'backward' ? [...way.nodes].reverse() : way.nodes;
    const oneWay = road.direction !== 'both';

    let previous: number | undefined;
    for (const id of ids) {
      if (previous !== undefined && previous !== id && inside(previous) && inside(id)) {
        // Overlapping ways can repeat a segment; keep only the first copy.
        const [low, high] = previous < id ? [previous, id] : [id, previous];
        const key = oneWay ? `${previous}>${id}` : `${low}=${high}`;
        if (!segments.has(key)) {
          segments.set(key, {
            a: previous,
            b: id,
            oneWay,
            roadType: road.roadType,
            name: road.name,
          });
        }
      }
      previous = id;
    }
  }

  return { segments: [...segments.values()], drivableWays };
}

function pushTo<T>(map: Map<number, T[]>, key: number, value: T): void {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

function keepLargestComponent(segments: readonly Segment[]): Segment[] {
  const adjacency = new Map<number, number[]>();
  for (const { a, b, oneWay } of segments) {
    pushTo(adjacency, a, b);
    if (oneWay) {
      if (!adjacency.has(b)) adjacency.set(b, []);
    } else {
      pushTo(adjacency, b, a);
    }
  }
  const component = largestStronglyConnectedComponent(adjacency);
  return segments.filter(({ a, b }) => component.has(a) && component.has(b));
}

/**
 * A shape point only bends the road: it joins exactly two segments with the same
 * attributes that continue in the same direction. Junctions, dead ends and
 * attribute changes are not shape points, so they stay as graph nodes.
 */
function isShapePoint(node: number, incident: readonly Segment[]): boolean {
  const [first, second, ...rest] = incident;
  if (!first || !second || rest.length > 0) return false;
  if (otherEnd(first, node) === otherEnd(second, node)) return false;
  if (
    first.roadType !== second.roadType ||
    first.name !== second.name ||
    first.oneWay !== second.oneWay
  ) {
    return false;
  }
  // One-way: traffic must flow in through one segment and out through the other.
  return !first.oneWay || (first.b === node) !== (second.b === node);
}

export function buildRoadGraph(elements: readonly OverpassElement[], bbox: BoundingBox): RoadGraph {
  const points = new Map<number, OverpassNode>();
  const ways: OverpassWay[] = [];
  for (const element of elements) {
    if (element.type === 'node') points.set(element.id, element);
    else ways.push(element);
  }
  // Sorted input keeps the output (and therefore database ids) deterministic.
  ways.sort((x, y) => x.id - y.id);

  const { segments, drivableWays } = toSegments(ways, points, bbox);
  const connected = keepLargestComponent(segments);

  const incidence = new Map<number, Segment[]>();
  for (const segment of connected) {
    pushTo(incidence, segment.a, segment);
    pushTo(incidence, segment.b, segment);
  }

  const point = (id: number): [number, number] => {
    const node = points.get(id);
    if (!node) throw new Error(`Missing coordinates for OSM node ${id}`);
    return [node.lat, node.lon];
  };

  const edges: GraphEdge[] = [];
  const usedNodes = new Set<number>();
  const visited = new Set<Segment>();
  let shapePointsMerged = 0;
  let loopsDropped = 0;

  const emit = (chain: readonly number[], segment: Segment) => {
    const from = chain[0];
    const to = chain.at(-1);
    if (from === undefined || to === undefined) return;
    const geometry = chain.map(point);
    const length = polylineLengthM(geometry.map(([lat, lng]) => ({ lat, lng })));
    edges.push({
      fromOsmId: from,
      toOsmId: to,
      lengthM: Math.max(length, MIN_EDGE_LENGTH_M),
      roadType: segment.roadType,
      speedLimitKmh: DEFAULT_SPEED_KMH[segment.roadType],
      name: segment.name,
      oneWay: segment.oneWay,
      geometry,
    });
    usedNodes.add(from);
    usedNodes.add(to);
  };

  /** Follows a road from a graph node until it reaches the next graph node. */
  const walk = (start: number, firstSegment: Segment, isNode: (id: number) => boolean) => {
    const chain = [start];
    let segment = firstSegment;
    let current = start;
    for (;;) {
      visited.add(segment);
      current = otherEnd(segment, current);
      chain.push(current);
      if (isNode(current)) break;
      const next = incidence.get(current)?.find((candidate) => !visited.has(candidate));
      if (!next) break;
      segment = next;
    }

    // A road that returns to where it started is never part of a best route.
    if (current === start) {
      loopsDropped++;
      return;
    }
    shapePointsMerged += chain.length - 2;

    // A one-way chain may have been walked against its direction of travel.
    if (firstSegment.oneWay && firstSegment.a !== start) chain.reverse();
    emit(chain, firstSegment);
    if (!firstSegment.oneWay) emit([...chain].reverse(), firstSegment);
  };

  const junctions = new Set<number>();
  for (const [node, incident] of incidence) {
    if (!isShapePoint(node, incident)) junctions.add(node);
  }
  const isJunction = (id: number) => junctions.has(id);

  for (const node of [...junctions].sort((x, y) => x - y)) {
    for (const segment of incidence.get(node) ?? []) {
      if (!visited.has(segment)) walk(node, segment, isJunction);
    }
  }
  // Anything left is a closed ring with no junction at all.
  for (const segment of connected) {
    if (!visited.has(segment)) {
      walk(segment.a, segment, (id) => id === segment.a || isJunction(id));
    }
  }

  const nodes = [...usedNodes]
    .sort((x, y) => x - y)
    .map((osmId) => {
      const [lat, lng] = point(osmId);
      return { osmId, lat, lng };
    });

  return {
    nodes,
    edges,
    stats: {
      drivableWays,
      segments: segments.length,
      segmentsOutsideLargestComponent: segments.length - connected.length,
      shapePointsMerged,
      loopsDropped,
    },
  };
}
