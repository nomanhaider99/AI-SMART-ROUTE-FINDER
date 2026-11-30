import { haversineM } from '@trf/routing-core';
import { describe, expect, it } from 'vitest';
import { bboxSchema, DEFAULT_BBOX } from './bbox';
import { largestStronglyConnectedComponent } from './components';
import { buildRoadGraph, type RoadGraph } from './osm-graph';
import type { OverpassElement } from './overpass';
import { classifyWay, DEFAULT_SPEED_KMH } from './road-rules';

const bbox = bboxSchema.parse(DEFAULT_BBOX);

/** Node `id` sits on a small grid inside the default bounding box. */
const node = (id: number, column: number, row: number): OverpassElement => ({
  type: 'node',
  id,
  lat: 24.85 + row * 0.001,
  lon: 67.05 + column * 0.001,
});

const way = (id: number, nodes: number[], tags: Record<string, string> = {}): OverpassElement => ({
  type: 'way',
  id,
  nodes,
  tags: { highway: 'residential', ...tags },
});

const pairs = (graph: RoadGraph): string[] =>
  graph.edges.map((edge) => `${edge.fromOsmId}>${edge.toOsmId}`).sort();

const line = [node(1, 0, 0), node(2, 1, 1), node(3, 2, 0), node(4, 3, 1)];

describe('classifyWay', () => {
  it.each([
    [{ highway: 'primary' }, 'both'],
    [{ highway: 'primary', oneway: 'yes' }, 'forward'],
    [{ highway: 'primary', oneway: '-1' }, 'backward'],
    [{ highway: 'motorway' }, 'forward'],
    [{ highway: 'motorway', oneway: 'no' }, 'both'],
    [{ highway: 'tertiary', junction: 'roundabout' }, 'forward'],
  ])('reads the direction of %o', (tags, direction) => {
    expect(classifyWay(tags)?.direction).toBe(direction);
  });

  it.each([
    [{ highway: 'footway' }],
    [{ highway: 'service' }],
    [{ highway: 'residential', access: 'private' }],
    [{ highway: 'residential', motor_vehicle: 'no' }],
    [{ highway: 'residential', area: 'yes' }],
    [{ highway: 'primary', oneway: 'reversible' }],
    [{ building: 'yes' }],
  ])('excludes %o', (tags) => {
    expect(classifyWay(tags)).toBeNull();
  });

  it('lets a specific access tag override a general one', () => {
    expect(classifyWay({ highway: 'residential', access: 'no', motorcar: 'yes' })).not.toBeNull();
  });

  it('has a positive default speed for every road type', () => {
    expect(Object.values(DEFAULT_SPEED_KMH).every((speed) => speed > 0)).toBe(true);
  });
});

describe('largestStronglyConnectedComponent', () => {
  it('drops nodes that cannot be reached and returned from', () => {
    const adjacency = new Map([
      [1, [2]],
      [2, [3]],
      [3, [1, 4]],
      [4, []],
      [5, [6]],
      [6, [5]],
    ]);
    expect([...largestStronglyConnectedComponent(adjacency)].sort()).toEqual([1, 2, 3]);
  });

  it('handles very long chains without overflowing the stack', () => {
    const size = 200_000;
    const adjacency = new Map(
      Array.from({ length: size }, (_, i) => [i, [(i + 1) % size]] as const),
    );
    expect(largestStronglyConnectedComponent(adjacency).size).toBe(size);
  });
});

describe('buildRoadGraph', () => {
  it('merges shape points and makes two directed edges for a two-way road', () => {
    const graph = buildRoadGraph([...line, way(10, [1, 2, 3, 4])], bbox);
    expect(graph.nodes.map((n) => n.osmId)).toEqual([1, 4]);
    expect(pairs(graph)).toEqual(['1>4', '4>1']);
    expect(graph.stats.shapePointsMerged).toBe(2);

    const [first, second] = graph.edges;
    expect(first?.geometry).toHaveLength(4);
    expect(second?.geometry).toEqual([...(first?.geometry ?? [])].reverse());
    expect(first?.oneWay).toBe(false);
  });

  it('merges across two ways that share attributes', () => {
    const graph = buildRoadGraph([...line, way(10, [1, 2]), way(11, [4, 3, 2])], bbox);
    expect(pairs(graph)).toEqual(['1>4', '4>1']);
  });

  it('keeps a node where road attributes change', () => {
    const graph = buildRoadGraph(
      [...line, way(10, [1, 2]), way(11, [2, 3, 4], { highway: 'primary' })],
      bbox,
    );
    expect(pairs(graph)).toEqual(['1>2', '2>1', '2>4', '4>2']);
  });

  it('keeps a node where the street name changes', () => {
    const graph = buildRoadGraph(
      [...line, way(10, [1, 2], { name: 'A' }), way(11, [2, 3], { name: 'B' })],
      bbox,
    );
    expect(graph.nodes.map((n) => n.osmId)).toEqual([1, 2, 3]);
  });

  it('keeps junctions as nodes', () => {
    const graph = buildRoadGraph(
      [...line, node(5, 1, 2), way(10, [1, 2, 3]), way(11, [2, 5])],
      bbox,
    );
    expect(graph.nodes.map((n) => n.osmId)).toEqual([1, 2, 3, 5]);
    expect(graph.edges).toHaveLength(6);
  });

  it('follows the legal direction around a one-way loop, including oneway=-1', () => {
    // 1 -> 2 -> 3 on one way; 3 -> 4 -> 1 written backwards with oneway=-1.
    // The primary road 1-3 creates junctions at both ends.
    const graph = buildRoadGraph(
      [
        ...line,
        way(10, [1, 2, 3], { oneway: 'yes' }),
        way(11, [1, 4, 3], { oneway: '-1' }),
        way(12, [1, 3], { highway: 'primary' }),
      ],
      bbox,
    );
    expect(pairs(graph)).toEqual(['1>3', '1>3', '3>1', '3>1']);
    const viaTwo = graph.edges.find((e) => e.geometry.length === 3 && e.fromOsmId === 1);
    const viaFour = graph.edges.find((e) => e.geometry.length === 3 && e.fromOsmId === 3);
    expect(viaTwo?.geometry[1]?.[1]).toBeCloseTo(67.051, 9);
    expect(viaFour?.geometry[1]?.[1]).toBeCloseTo(67.053, 9);
    expect(viaTwo?.oneWay).toBe(true);
  });

  it('removes one-way dead ends that cannot be left again', () => {
    const graph = buildRoadGraph(
      [...line, way(10, [1, 2]), way(11, [2, 3], { oneway: 'yes' })],
      bbox,
    );
    expect(pairs(graph)).toEqual(['1>2', '2>1']);
    expect(graph.stats.segmentsOutsideLargestComponent).toBe(1);
  });

  it('removes disconnected islands', () => {
    const graph = buildRoadGraph(
      [...line, node(8, 10, 10), node(9, 11, 10), way(10, [1, 2, 3, 4]), way(11, [8, 9])],
      bbox,
    );
    expect(graph.nodes.map((n) => n.osmId)).toEqual([1, 4]);
  });

  it('drops a loop road that starts and ends at the same junction', () => {
    const graph = buildRoadGraph(
      [...line, node(5, 1, 3), way(10, [1, 2, 4]), way(11, [2, 3, 5, 2])],
      bbox,
    );
    expect(graph.stats.loopsDropped).toBe(1);
    expect(graph.edges.every((edge) => edge.fromOsmId !== edge.toOsmId)).toBe(true);
  });

  it('copes with a ring that has no junction', () => {
    const graph = buildRoadGraph([...line, way(10, [1, 2, 3, 4, 1])], bbox);
    expect(graph.edges).toEqual([]);
    expect(graph.nodes).toEqual([]);
  });

  it('ignores segments that leave the bounding box', () => {
    const outside: OverpassElement = { type: 'node', id: 7, lat: 25.5, lon: 67.05 };
    const graph = buildRoadGraph([...line, outside, way(10, [1, 2, 7])], bbox);
    expect(graph.nodes.map((n) => n.osmId)).toEqual([1, 2]);
  });

  it('never makes an edge shorter than the straight line (heuristic consistency)', () => {
    const graph = buildRoadGraph(
      [...line, node(5, 1, 2), way(10, [1, 2, 3, 4]), way(11, [2, 5])],
      bbox,
    );
    const position = new Map(graph.nodes.map((n) => [n.osmId, n]));
    for (const edge of graph.edges) {
      const from = position.get(edge.fromOsmId);
      const to = position.get(edge.toOsmId);
      if (!from || !to) throw new Error('edge refers to a missing node');
      expect(edge.lengthM).toBeGreaterThanOrEqual(haversineM(from, to));
    }
  });
});

describe('bboxSchema', () => {
  it('parses the default box', () => {
    expect(bbox).toEqual({ south: 24.78, west: 66.97, north: 24.97, east: 67.15 });
  });

  it.each(['1,2,3', '25,67,24,68', '24,68,25,67', 'a,b,c,d', '24,,25,68'])(
    'rejects %s',
    (value) => {
      expect(bboxSchema.safeParse(value).success).toBe(false);
    },
  );
});
