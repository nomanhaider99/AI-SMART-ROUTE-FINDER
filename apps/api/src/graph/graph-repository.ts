import type { GraphBoundsResponse } from '@trf/shared';
import { count, max, min } from 'drizzle-orm';
import type { Database } from '../db/client';
import { edges, nodes } from '../db/schema';
import type { GraphData } from './graph-store';

export async function getGraphBounds(db: Database): Promise<GraphBoundsResponse> {
  const [[nodeStats], [edgeStats]] = await Promise.all([
    db
      .select({
        total: count(),
        minLat: min(nodes.lat),
        minLng: min(nodes.lng),
        maxLat: max(nodes.lat),
        maxLng: max(nodes.lng),
      })
      .from(nodes),
    db.select({ total: count() }).from(edges),
  ]);

  const { minLat, minLng, maxLat, maxLng } = nodeStats ?? {};
  const bounds =
    minLat == null || minLng == null || maxLat == null || maxLng == null
      ? null
      : { minLat, minLng, maxLat, maxLng };

  return {
    nodeCount: nodeStats?.total ?? 0,
    edgeCount: edgeStats?.total ?? 0,
    bounds,
  };
}

/** Reads the whole road network as one consistent view, even during a re-import. */
export function loadGraphData(db: Database): Promise<GraphData> {
  return db.transaction(
    async (tx) => ({
      nodes: await tx.select({ id: nodes.id, lat: nodes.lat, lng: nodes.lng }).from(nodes),
      edges: await tx
        .select({
          id: edges.id,
          from: edges.fromNode,
          to: edges.toNode,
          lengthM: edges.lengthM,
          speedLimitKmh: edges.speedLimitKmh,
          roadType: edges.roadType,
          name: edges.name,
          oneWay: edges.oneWay,
          geometry: edges.geometry,
        })
        .from(edges),
    }),
    { isolationLevel: 'repeatable read', accessMode: 'read only' },
  );
}
