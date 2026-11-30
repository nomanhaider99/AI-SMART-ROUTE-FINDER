/** A uniform grid over node coordinates, for snapping a clicked point to a node. */
import { EARTH_RADIUS_M, haversineM, type GraphNode, type LatLng } from '@trf/routing-core';

/** About 550 m north to south. */
const DEFAULT_CELL_DEGREES = 0.005;

const METRES_PER_DEGREE = (EARTH_RADIUS_M * Math.PI) / 180;

export interface NearestNode {
  node: GraphNode;
  distanceM: number;
}

export interface SpatialIndex {
  /** The closest node within `maxDistanceM`; ties go to the lowest node id. */
  nearest(point: LatLng, maxDistanceM: number): NearestNode | undefined;
}

export function createSpatialIndex(
  nodes: Iterable<GraphNode>,
  cellDegrees = DEFAULT_CELL_DEGREES,
): SpatialIndex {
  const cells = new Map<string, GraphNode[]>();
  let minLat = Number.POSITIVE_INFINITY;
  let maxLat = Number.NEGATIVE_INFINITY;
  const cellOf = (degrees: number) => Math.floor(degrees / cellDegrees);

  for (const node of nodes) {
    const key = `${cellOf(node.lat)},${cellOf(node.lng)}`;
    const cell = cells.get(key);
    if (cell) cell.push(node);
    else cells.set(key, [node]);
    minLat = Math.min(minLat, node.lat);
    maxLat = Math.max(maxLat, node.lat);
  }

  return {
    nearest(point, maxDistanceM) {
      // Quick rejection of points far north or south of every node. This also
      // keeps the ring search below away from the poles, where cells get narrow.
      const latitudeGap = Math.max(minLat - point.lat, point.lat - maxLat, 0);
      if (latitudeGap * METRES_PER_DEGREE > maxDistanceM) return undefined;

      // The narrowest a cell can be (east to west) in the area searched, with a
      // 1% safety margin.
      const widestLatitude = Math.min(89, Math.max(Math.abs(minLat), Math.abs(maxLat)) + 1);
      const minCellM =
        cellDegrees * METRES_PER_DEGREE * Math.cos((widestLatitude * Math.PI) / 180) * 0.99;

      const row = cellOf(point.lat);
      const column = cellOf(point.lng);
      let best: NearestNode | undefined;

      const visit = (r: number, c: number) => {
        for (const node of cells.get(`${r},${c}`) ?? []) {
          const distanceM = haversineM(point, node);
          if (distanceM > maxDistanceM) continue;
          if (
            !best ||
            distanceM < best.distanceM ||
            (distanceM === best.distanceM && node.id < best.node.id)
          ) {
            best = { node, distanceM };
          }
        }
      };

      // Search square rings outwards. Anything in ring n is at least (n - 1)
      // cells away, so stop once that exceeds the best distance found so far.
      for (let ring = 0; (ring - 1) * minCellM <= (best?.distanceM ?? maxDistanceM); ring++) {
        if (ring === 0) {
          visit(row, column);
          continue;
        }
        for (let offset = -ring; offset <= ring; offset++) {
          visit(row - ring, column + offset);
          visit(row + ring, column + offset);
        }
        for (let offset = -ring + 1; offset < ring; offset++) {
          visit(row + offset, column - ring);
          visit(row + offset, column + ring);
        }
      }
      return best;
    },
  };
}
