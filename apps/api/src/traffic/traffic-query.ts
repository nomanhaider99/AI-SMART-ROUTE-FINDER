import { CONGESTION_MULTIPLIERS } from '@trf/routing-core';
import type { BoundingBoxInput, TrafficEdge } from '@trf/shared';
import type { GraphSnapshot } from '../graph/graph-store';
import type { IncidentEffect } from '../routing/live-conditions';
import type { TrafficView } from './traffic-service';

/**
 * Roads overlapping a bounding box, major roads first. At most `limit` are
 * returned; `total` counts all matches.
 */
export function trafficInView(
  snapshot: GraphSnapshot,
  box: BoundingBoxInput,
  traffic: TrafficView,
  effects: ReadonlyMap<number, IncidentEffect>,
  limit: number,
): { edges: TrafficEdge[]; total: number; truncated: boolean } {
  const edges: TrafficEdge[] = [];
  let total = 0;
  for (const road of snapshot.roadsByImportance) {
    const { bounds } = road;
    if (
      bounds.maxLat < box.south ||
      bounds.minLat > box.north ||
      bounds.maxLng < box.west ||
      bounds.minLng > box.east
    ) {
      continue;
    }
    total++;
    if (edges.length >= limit) continue;
    const level = traffic.congestion.get(road.id) ?? 'free';
    const effect = effects.get(road.id);
    edges.push({
      edgeId: road.id,
      roadType: road.roadType,
      name: road.name,
      oneWay: road.oneWay,
      level,
      multiplier: CONGESTION_MULTIPLIERS[level],
      closed: effect?.closed ?? false,
      incidentMultiplier: effect?.multiplier ?? 1,
      geometry: road.geometry,
    });
  }
  return { edges, total, truncated: total > edges.length };
}
