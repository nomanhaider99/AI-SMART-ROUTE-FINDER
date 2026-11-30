/** The in-memory road graph. Searches only ever read from here, never from the DB. */
import { createGraph, type Graph, type GraphEdge, type GraphNode } from '@trf/routing-core';
import type { EdgeGeometry } from '../db/schema';
import { HttpError } from '../http/errors';
import { createSpatialIndex, type SpatialIndex } from './spatial-index';

export interface GraphData {
  nodes: GraphNode[];
  edges: (GraphEdge & { geometry: EdgeGeometry })[];
}

/** One consistent, immutable view of the road network. */
export interface GraphSnapshot {
  graph: Graph;
  edgeGeometry: ReadonlyMap<number, EdgeGeometry>;
  spatialIndex: SpatialIndex;
}

export function buildSnapshot({ nodes, edges }: GraphData): GraphSnapshot {
  return {
    graph: createGraph(
      nodes,
      edges.map(({ id, from, to, lengthM, speedLimitKmh }) => ({
        id,
        from,
        to,
        lengthM,
        speedLimitKmh,
      })),
    ),
    edgeGeometry: new Map(edges.map((edge) => [edge.id, edge.geometry])),
    spatialIndex: createSpatialIndex(nodes),
  };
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
    if (this.#snapshot) return Promise.resolve(this.#snapshot);
    return this.#pending ?? this.refresh();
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
