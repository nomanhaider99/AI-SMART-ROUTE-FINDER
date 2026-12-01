import {
  SEARCH_ALGORITHMS,
  travelTimeS,
  type ConditionLookup,
  type SearchResult,
} from '@trf/routing-core';
import type { Algorithm, LatLngInput, RouteMode, RouteResult, SnappedPoint } from '@trf/shared';
import type { EdgeGeometry } from '../db/schema';
import type { GraphSnapshot } from '../graph/graph-store';
import { HttpError } from '../http/errors';
import { withSpanSync } from '../observability/spans';
import type { StoredRun } from './route-repository';

/** A point further than this from every road is rejected rather than snapped. */
export const MAX_SNAP_DISTANCE_M = 2000;

export function snapPoint(
  snapshot: GraphSnapshot,
  point: LatLngInput,
  label: string,
): SnappedPoint {
  const nearest = snapshot.spatialIndex.nearest(point, MAX_SNAP_DISTANCE_M);
  if (!nearest) {
    throw new HttpError(
      422,
      'NO_NEARBY_ROAD',
      `No road within ${MAX_SNAP_DISTANCE_M} m of the ${label}`,
    );
  }
  const { node, distanceM } = nearest;
  return { nodeId: node.id, lat: node.lat, lng: node.lng, snapDistanceM: distanceM };
}

export interface RouteRequestContext {
  startNode: number;
  endNode: number;
  mode: RouteMode;
  departureTime: Date;
}

export interface RunOptions {
  dfsMaxExpansions: number;
}

export interface RunContext extends RouteRequestContext {
  /** Traffic and incidents at the departure time, fixed for the whole search. */
  conditions: ConditionLookup;
}

const finiteOrNull = (value: number): number | null => (Number.isFinite(value) ? value : null);

/** Joins the edge polylines of a path, without repeating the shared end points. */
function pathGeometry(snapshot: GraphSnapshot, search: SearchResult): EdgeGeometry {
  if (!search.found) return [];
  if (search.pathEdgeIds.length === 0) {
    const [nodeId] = search.path;
    const node = nodeId === undefined ? undefined : snapshot.graph.node(nodeId);
    return node ? [[node.lat, node.lng]] : [];
  }
  const geometry: EdgeGeometry = [];
  for (const edgeId of search.pathEdgeIds) {
    const points = snapshot.roads.get(edgeId)?.geometry ?? [];
    for (let i = geometry.length === 0 ? 0 : 1; i < points.length; i++) {
      const point = points[i];
      if (point) geometry.push(point);
    }
  }
  return geometry;
}

/** Travel time along the path under the same conditions the search used. */
function pathDurationS(
  snapshot: GraphSnapshot,
  search: SearchResult,
  conditions: ConditionLookup,
): number | null {
  if (!search.found) return null;
  return search.pathEdgeIds.reduce((total, edgeId) => {
    const edge = snapshot.graph.edge(edgeId);
    if (!edge) throw new Error(`Path refers to unknown edge ${edgeId}`);
    return total + travelTimeS(edge, conditions(edge));
  }, 0);
}

export const arrivalTime = (departure: Date, durationS: number | null): string | null =>
  durationS === null ? null : new Date(departure.getTime() + durationS * 1000).toISOString();

export function runAlgorithm(
  snapshot: GraphSnapshot,
  context: RunContext,
  algorithm: Algorithm,
  options: RunOptions,
): { result: RouteResult; run: StoredRun } {
  const search = withSpanSync(
    `search ${algorithm}`,
    { 'search.algorithm': algorithm, 'search.mode': context.mode },
    (span) => {
      const result = SEARCH_ALGORITHMS[algorithm](
        snapshot.graph,
        context.startNode,
        context.endNode,
        {
          mode: context.mode,
          conditions: context.conditions,
          clock: () => performance.now(),
          ...(algorithm === 'dfs' ? { maxExpansions: options.dfsMaxExpansions } : {}),
        },
      );
      span.setAttributes({
        'search.found': result.found,
        'search.nodes_expanded': result.nodesExpanded,
        'search.stop_reason': result.stopReason,
      });
      return result;
    },
  );

  const durationS = pathDurationS(snapshot, search, context.conditions);
  const { found, stopReason, nodesExpanded, maxFrontier, runtimeMs, path, pathEdgeIds } = search;
  const distanceM = finiteOrNull(search.distanceM);
  const cost = finiteOrNull(search.cost);
  const shared = {
    algorithm,
    found,
    stopReason,
    distanceM,
    nodesExpanded,
    maxFrontier,
    runtimeMs,
    path,
    pathEdgeIds,
  };

  return {
    result: {
      ...shared,
      cost,
      costUnit: context.mode === 'fastest' ? 's' : 'm',
      durationS,
      eta: arrivalTime(context.departureTime, durationS),
      geometry: pathGeometry(snapshot, search),
    },
    run: { ...shared, pathCost: cost, exploredOrder: search.exploredOrder },
  };
}
