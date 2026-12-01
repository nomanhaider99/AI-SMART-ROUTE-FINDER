/** A small invented street grid in central Karachi for the end-to-end tests. */
import { haversineM } from '@trf/routing-core';
import type { RoadGraph } from '../scripts/lib/osm-graph';

export const GRID_SIZE = 6;
const SPACING = 0.004;
const SOUTH = 24.855;
const WEST = 67.025;

export const gridPoint = (row: number, column: number) => ({
  lat: SOUTH + row * SPACING,
  lng: WEST + column * SPACING,
});

/** Two-way streets: "Test Avenue n" run east-west, "Test Street n" north-south. */
export function fixtureGraph(): RoadGraph {
  const osmId = (row: number, column: number) => row * GRID_SIZE + column + 1;
  const nodes = [];
  const edges: RoadGraph['edges'] = [];
  for (let row = 0; row < GRID_SIZE; row++) {
    for (let column = 0; column < GRID_SIZE; column++) {
      nodes.push({ osmId: osmId(row, column), ...gridPoint(row, column) });
    }
  }
  const road = (a: [number, number], b: [number, number], name: string) => {
    for (const [from, to] of [
      [a, b],
      [b, a],
    ] as const) {
      const start = gridPoint(...from);
      const end = gridPoint(...to);
      edges.push({
        fromOsmId: osmId(...from),
        toOsmId: osmId(...to),
        lengthM: haversineM(start, end),
        roadType: 'tertiary',
        speedLimitKmh: 40,
        name,
        oneWay: false,
        geometry: [
          [start.lat, start.lng],
          [end.lat, end.lng],
        ],
      });
    }
  };
  for (let row = 0; row < GRID_SIZE; row++) {
    for (let column = 0; column < GRID_SIZE; column++) {
      if (column + 1 < GRID_SIZE) {
        road([row, column], [row, column + 1], `Test Avenue ${row + 1}`);
      }
      if (row + 1 < GRID_SIZE) {
        road([row, column], [row + 1, column], `Test Street ${column + 1}`);
      }
    }
  }
  return {
    nodes,
    edges,
    stats: {
      drivableWays: GRID_SIZE * 2,
      segments: edges.length / 2,
      segmentsOutsideLargestComponent: 0,
      shapePointsMerged: 0,
      loopsDropped: 0,
    },
  };
}
