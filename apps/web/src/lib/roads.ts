/** Geometry helpers for the traffic overlay and for picking a road on the map. */
import type { CongestionLevel, LatLngInput, TrafficEdge } from '@trf/shared';
import { CONGESTION_LEVELS } from '@trf/shared';

const METRES_PER_DEGREE = 111_195;

/** Distance from a point to a polyline, using a flat approximation (fine at street scale). */
export function distanceToLineM(point: LatLngInput, line: readonly [number, number][]): number {
  const scale = Math.cos((point.lat * Math.PI) / 180);
  const toXY = ([lat, lng]: readonly [number, number]) =>
    [(lng - point.lng) * METRES_PER_DEGREE * scale, (lat - point.lat) * METRES_PER_DEGREE] as const;

  let best = Infinity;
  let previous: readonly [number, number] | undefined;
  for (const vertex of line) {
    const current = toXY(vertex);
    if (previous) {
      const dx = current[0] - previous[0];
      const dy = current[1] - previous[1];
      const lengthSquared = dx * dx + dy * dy;
      // How far along the segment the closest point lies, from 0 to 1.
      const along =
        lengthSquared === 0
          ? 0
          : Math.min(1, Math.max(0, -(previous[0] * dx + previous[1] * dy) / lengthSquared));
      best = Math.min(best, Math.hypot(previous[0] + along * dx, previous[1] + along * dy));
    } else {
      best = Math.hypot(current[0], current[1]);
    }
    previous = current;
  }
  return best;
}

/** The road closest to a click, if one is near enough. Ties go to the lowest edge id. */
export function nearestRoad(
  point: LatLngInput,
  edges: readonly TrafficEdge[],
  maxDistanceM: number,
): TrafficEdge | undefined {
  let best: TrafficEdge | undefined;
  let bestDistance = maxDistanceM;
  for (const edge of edges) {
    const distance = distanceToLineM(point, edge.geometry);
    if (
      distance < bestDistance - 0.01 ||
      (distance <= bestDistance + 0.01 && (!best || edge.edgeId < best.edgeId))
    ) {
      if (distance > maxDistanceM) continue;
      best = edge;
      bestDistance = distance;
    }
  }
  return best;
}

export interface DrawnRoad {
  key: string;
  geometry: [number, number][];
  roadType: TrafficEdge['roadType'];
  level: CongestionLevel;
  closed: boolean;
  slowed: boolean;
  label: string;
}

const lineKey = (geometry: readonly [number, number][]): string => {
  const forward = geometry.map((point) => point.join(',')).join(';');
  const backward = geometry
    .toReversed()
    .map((point) => point.join(','))
    .join(';');
  return forward < backward ? forward : backward;
};

const severity = (level: CongestionLevel): number => CONGESTION_LEVELS.indexOf(level);

/**
 * Both directions of a two-way road share one line on the map, so they are drawn
 * once, showing whichever direction is worse.
 */
export function mergeDirections(edges: readonly TrafficEdge[]): DrawnRoad[] {
  const lines = new Map<string, DrawnRoad>();
  for (const edge of edges) {
    const key = lineKey(edge.geometry);
    const slowed = edge.incidentMultiplier > 1;
    const existing = lines.get(key);
    if (!existing) {
      lines.set(key, {
        key,
        geometry: edge.geometry,
        roadType: edge.roadType,
        level: edge.level,
        closed: edge.closed,
        slowed,
        label: edge.name ?? 'Unnamed road',
      });
      continue;
    }
    if (severity(edge.level) > severity(existing.level)) existing.level = edge.level;
    existing.closed ||= edge.closed;
    existing.slowed ||= slowed;
  }
  return [...lines.values()];
}
