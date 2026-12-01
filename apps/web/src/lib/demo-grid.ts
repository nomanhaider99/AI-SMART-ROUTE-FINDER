/**
 * The street grid behind the landing-page demonstration. It is invented, but it is
 * searched by the same routing-core code that searches Karachi.
 */
import {
  createGraph,
  haversineM,
  type Graph,
  type GraphEdge,
  type GraphNode,
} from '@trf/routing-core';

export const DEMO_COLUMNS = 30;
export const DEMO_ROWS = 20;
const SPACING_DEGREES = 0.001;

export interface DemoGrid {
  graph: Graph;
  startId: number;
  goalId: number;
  /** Node positions scaled to 0..1, with y pointing down. */
  position: (id: number) => { x: number; y: number };
  streets: [number, number][];
}

/** Deterministic pseudo-random numbers in [0, 1). */
function sequence(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 48_271) % 2_147_483_647;
    return state / 2_147_483_647;
  };
}

export function createDemoGrid(seed = 7): DemoGrid {
  const random = sequence(seed);
  const nodes: GraphNode[] = [];
  for (let row = 0; row < DEMO_ROWS; row++) {
    for (let column = 0; column < DEMO_COLUMNS; column++) {
      nodes.push({
        id: row * DEMO_COLUMNS + column,
        lat: 24.9 - (row + (random() - 0.5) * 0.5) * SPACING_DEGREES,
        lng: 67 + (column + (random() - 0.5) * 0.5) * SPACING_DEGREES,
      });
    }
  }

  const streets: [number, number][] = [];
  const edges: GraphEdge[] = [];
  const join = (a: number, b: number, keepAlways: boolean) => {
    // Some blocks are missing, so searches have to work around them. The bottom
    // row and left column are kept, which keeps every corner reachable.
    if (!keepAlways && random() < 0.17) return;
    const from = nodes[a];
    const to = nodes[b];
    if (!from || !to) return;
    const lengthM = haversineM(from, to);
    streets.push([a, b]);
    edges.push(
      { id: edges.length, from: a, to: b, lengthM, speedLimitKmh: 40 },
      { id: edges.length + 1, from: b, to: a, lengthM, speedLimitKmh: 40 },
    );
  };
  for (let row = 0; row < DEMO_ROWS; row++) {
    for (let column = 0; column < DEMO_COLUMNS; column++) {
      const id = row * DEMO_COLUMNS + column;
      if (column + 1 < DEMO_COLUMNS) join(id, id + 1, row === DEMO_ROWS - 1);
      if (row + 1 < DEMO_ROWS) join(id, id + DEMO_COLUMNS, column === 0);
    }
  }

  return {
    graph: createGraph(nodes, edges),
    startId: 14 * DEMO_COLUMNS + 6,
    goalId: 5 * DEMO_COLUMNS + 24,
    position: (id) => {
      const node = nodes[id];
      return {
        x: node ? ((node.lng - 67) / SPACING_DEGREES + 0.5) / DEMO_COLUMNS : 0,
        y: node ? ((24.9 - node.lat) / SPACING_DEGREES + 0.5) / DEMO_ROWS : 0,
      };
    },
    streets,
  };
}
