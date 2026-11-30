export interface LatLng {
  readonly lat: number;
  readonly lng: number;
}

/** Mean Earth radius in metres. */
export const EARTH_RADIUS_M = 6_371_008.8;

const toRadians = (degrees: number): number => (degrees * Math.PI) / 180;

/**
 * Great-circle distance in metres.
 *
 * Edge lengths (OSM import) and the A* heuristic must both use this function:
 * PLAN.md section 1A relies on that for a consistent heuristic.
 */
export function haversineM(a: LatLng, b: LatLng): number {
  const sinLat = Math.sin(toRadians(b.lat - a.lat) / 2);
  const sinLng = Math.sin(toRadians(b.lng - a.lng) / 2);
  const h =
    sinLat * sinLat + Math.cos(toRadians(a.lat)) * Math.cos(toRadians(b.lat)) * sinLng * sinLng;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Length of a polyline in metres. Never smaller than the straight-line distance
 * between its ends, even after floating-point error.
 */
export function polylineLengthM(points: readonly LatLng[]): number {
  const first = points[0];
  const last = points[points.length - 1];
  if (!first || !last) return 0;

  let total = 0;
  let previous = first;
  for (const point of points) {
    total += haversineM(previous, point);
    previous = point;
  }
  return Math.max(total, haversineM(first, last));
}
