/** The in-memory road graph. Searches only ever read from here, never from the DB. */
import { createGraph, type Graph, type GraphEdge, type GraphNode } from '@trf/routing-core';
import { ROAD_TYPES, type RoadType } from '@trf/shared';
import type { EdgeGeometry } from '../db/schema';
import { withSpan } from '../observability/spans';
import { HttpError } from '../http/errors';
import type { TrafficRoad } from '../traffic/provider';
import { createSpatialIndex, type SpatialIndex } from './spatial-index';

export interface RoadAttributes {
  roadType: RoadType;
  name: string | null;
  oneWay: boolean;
  geometry: EdgeGeometry;
}

export interface GraphData {
  nodes: GraphNode[];
  edges: (GraphEdge & RoadAttributes)[];
}

/** Display and traffic details of one directed edge. */
export interface Road extends RoadAttributes {
  id: number;
  bounds: { minLat: number; minLng: number; maxLat: number; maxLng: number };
}

/** One consistent, immutable view of the road network. */
export interface GraphSnapshot {
  graph: Graph;
  roads: ReadonlyMap<number, Road>;
  /** Most important road types first (motorway ... residential). */
  roadsByImportance: readonly Road[];
  trafficRoads: readonly TrafficRoad[];
  spatialIndex: SpatialIndex;
}

function boundsOf(geometry: EdgeGeometry): Road['bounds'] {
  const bounds = { minLat: Infinity, minLng: Infinity, maxLat: -Infinity, maxLng: -Infinity };
  for (const [lat, lng] of geometry) {
    bounds.minLat = Math.min(bounds.minLat, lat);
    bounds.maxLat = Math.max(bounds.maxLat, lat);
    bounds.minLng = Math.min(bounds.minLng, lng);
    bounds.maxLng = Math.max(bounds.maxLng, lng);
  }
  return bounds;
}

export function buildSnapshot({ nodes, edges }: GraphData): GraphSnapshot {
  const graph = createGraph(
    nodes,
    edges.map(({ id, from, to, lengthM, speedLimitKmh }) => ({
      id,
      from,
      to,
      lengthM,
      speedLimitKmh,
    })),
  );

  const roads = new Map<number, Road>();
  const trafficRoads: TrafficRoad[] = [];
  for (const { id, roadType, name, oneWay, geometry } of edges) {
    const bounds = boundsOf(geometry);
    roads.set(id, { id, roadType, name, oneWay, geometry, bounds });
    trafficRoads.push({
      id,
      roadType,
      midpoint: {
        lat: (bounds.minLat + bounds.maxLat) / 2,
        lng: (bounds.minLng + bounds.maxLng) / 2,
      },
    });
  }

  const rank = new Map(ROAD_TYPES.map((type, index) => [type, index]));
  const roadsByImportance = [...roads.values()].sort(
    (a, b) => (rank.get(a.roadType) ?? 0) - (rank.get(b.roadType) ?? 0) || a.id - b.id,
  );

  return {
    graph,
    roads,
    roadsByImportance,
    trafficRoads,
    spatialIndex: createSpatialIndex(nodes),
  };
}

/**
 * The opposite direction of a two-way road: the edge running back along the same
 * geometry. One-way roads have none.
 */
export function twinOf({ graph, roads }: GraphSnapshot, edgeId: number): number | undefined {
  const edge = graph.edge(edgeId);
  const road = roads.get(edgeId);
  if (!edge || !road || road.oneWay) return undefined;
  const index = graph.indexOf(edge.to);
  if (index === undefined) return undefined;

  return graph.arcsFrom(index).find(({ edge: candidate }) => {
    const other = roads.get(candidate.id);
    if (candidate.id === edgeId || candidate.to !== edge.from || !other || other.oneWay) {
      return false;
    }
    const length = road.geometry.length;
    return (
      other.geometry.length === length &&
      other.geometry.every(([lat, lng], i) => {
        const mirrored = road.geometry[length - 1 - i];
        return mirrored?.[0] === lat && mirrored[1] === lng;
      })
    );
  })?.edge.id;
}

export interface GraphStoreEvents {
  onLoaded?: (snapshot: GraphSnapshot, milliseconds: number) => void;
  onError?: (error: unknown) => void;
}

export class GraphStore {
  readonly #load: () => Promise<GraphData>;
  readonly #events: GraphStoreEvents;
  #snapshot: GraphSnapshot | undefined;
  #pending: Promise<GraphSnapshot> | undefined;

  constructor(load: () => Promise<GraphData>, events: GraphStoreEvents = {}) {
    this.#load = load;
    this.#events = events;
  }

  /** The cached graph, loading it first if necessary. */
  get(): Promise<GraphSnapshot> {
    const cached = this.#snapshot;
    return withSpan('graph.cache.lookup', { 'cache.hit': cached !== undefined }, () =>
      cached ? Promise.resolve(cached) : (this.#pending ?? this.refresh()),
    );
  }

  /** The cached graph if there is one, without loading. */
  peek(): GraphSnapshot | undefined {
    return this.#snapshot;
  }

  /**
   * Reloads from the database and swaps the new graph in at once. Requests keep
   * using the old graph meanwhile, and keep it if the reload fails. A refresh
   * requested during another load runs after it, so it never returns older data.
   */
  refresh(): Promise<GraphSnapshot> {
    const previous = this.#pending?.catch(() => undefined) ?? Promise.resolve(undefined);
    const next = previous.then(() => this.#reload());
    this.#pending = next;
    const clear = () => {
      if (this.#pending === next) this.#pending = undefined;
    };
    next.then(clear, clear);
    return next;
  }

  async #reload(): Promise<GraphSnapshot> {
    const startedAt = performance.now();
    let snapshot: GraphSnapshot;
    try {
      snapshot = buildSnapshot(await this.#load());
    } catch (error) {
      this.#events.onError?.(error);
      throw new HttpError(503, 'GRAPH_UNAVAILABLE', 'The road graph could not be loaded');
    }
    // An empty graph is not cached, so an import is picked up by the next request.
    if (snapshot.graph.nodeCount === 0) {
      throw new HttpError(503, 'GRAPH_EMPTY', 'No road data has been imported yet');
    }
    this.#snapshot = snapshot;
    this.#events.onLoaded?.(snapshot, performance.now() - startedAt);
    return snapshot;
  }
}
