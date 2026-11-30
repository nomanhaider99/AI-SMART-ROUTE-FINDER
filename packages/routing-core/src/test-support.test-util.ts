/** Helpers for routing-core tests only (not exported from the package). */
import { haversineM } from './geo';
import { createGraph, type Graph, type GraphEdge, type GraphNode } from './graph';

/** A node placed by offsets in thousandths of a degree (about 100 m each). */
export const at = (id: number, east: number, north: number): GraphNode => ({
  id,
  lat: 24.85 + north / 1000,
  lng: 67.05 + east / 1000,
});

export interface RoadSpec {
  id: number;
  from: number;
  to: number;
  /** Road length as a multiple of the straight-line distance (>= 1). */
  detour?: number;
  speedLimitKmh?: number;
}

export function graphOf(nodes: GraphNode[], roads: RoadSpec[]): Graph {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const edges = roads.map(({ id, from, to, detour = 1, speedLimitKmh = 36 }): GraphEdge => {
    const a = byId.get(from);
    const b = byId.get(to);
    if (!a || !b) throw new Error(`road ${id} refers to a missing node`);
    return { id, from, to, lengthM: haversineM(a, b) * detour, speedLimitKmh };
  });
  return createGraph(nodes, edges);
}

/** Small deterministic pseudo-random generator (mulberry32). */
export function randomSource(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}
