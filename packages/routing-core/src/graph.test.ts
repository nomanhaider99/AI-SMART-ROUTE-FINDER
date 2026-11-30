import { describe, expect, it } from 'vitest';
import { edgeCost, freeFlowTimeS, travelTimeS } from './cost';
import { haversineM } from './geo';
import { createGraph, GraphError, type GraphEdge } from './graph';
import { createHeuristic } from './heuristic';
import { at, graphOf } from './test-support.test-util';

const a = at(1, 0, 0);
const b = at(2, 1, 0);
const road: GraphEdge = { id: 10, from: 1, to: 2, lengthM: 500, speedLimitKmh: 36 };

describe('createGraph', () => {
  it('indexes nodes and edges', () => {
    const graph = createGraph([a, b], [road]);
    expect(graph.nodeCount).toBe(2);
    expect(graph.edgeCount).toBe(1);
    expect(graph.maxSpeedKmh).toBe(36);
    expect(graph.node(2)).toEqual(b);
    expect(graph.node(99)).toBeUndefined();
    expect(graph.edge(10)).toEqual(road);
    expect(graph.edge(99)).toBeUndefined();
    expect(graph.arcsFrom(0).map((arc) => arc.edge.id)).toEqual([10]);
    expect(graph.arcsFrom(1)).toEqual([]);
    expect(graph.arcsFrom(99)).toEqual([]);
    expect(() => graph.nodeAt(99)).toThrow(GraphError);
  });

  it('orders outgoing edges by destination, then edge id', () => {
    const graph = createGraph(
      [a, b, at(3, 0, 1)],
      [
        { ...road, id: 3, to: 3 },
        { ...road, id: 2 },
        { ...road, id: 1 },
      ],
    );
    expect(graph.arcsFrom(0).map((arc) => arc.edge.id)).toEqual([1, 2, 3]);
  });

  it.each([
    ['a duplicate node', () => createGraph([a, a], [])],
    ['bad coordinates', () => createGraph([{ id: 1, lat: Number.NaN, lng: 0 }], [])],
    ['a duplicate edge', () => createGraph([a, b], [road, road])],
    ['a missing start node', () => createGraph([a, b], [{ ...road, from: 9 }])],
    ['a missing end node', () => createGraph([a, b], [{ ...road, to: 9 }])],
    ['a zero speed', () => createGraph([a, b], [{ ...road, speedLimitKmh: 0 }])],
    ['a negative length', () => createGraph([a, b], [{ ...road, lengthM: -1 }])],
    [
      'an edge shorter than the straight line (inconsistent heuristic)',
      () => createGraph([a, b], [{ ...road, lengthM: haversineM(a, b) - 0.01 }]),
    ],
  ])('rejects %s', (_label, build) => {
    expect(build).toThrow(GraphError);
  });
});

describe('cost function (PLAN.md sections 1A and 4)', () => {
  it('computes free-flow time from length and speed', () => {
    // 500 m at 36 km/h = 10 m/s.
    expect(freeFlowTimeS(road)).toBeCloseTo(50, 12);
  });

  it('multiplies congestion and incident slowdowns in fastest mode', () => {
    const condition = { congestionMultiplier: 1.8, incidentMultiplier: 1.5 };
    expect(travelTimeS(road, condition)).toBeCloseTo(135, 10);
    expect(edgeCost(road, 'fastest', condition)).toBeCloseTo(135, 10);
  });

  it('uses only length in shortest mode', () => {
    expect(edgeCost(road, 'shortest', { congestionMultiplier: 4 })).toBe(500);
  });

  it.each(['fastest', 'shortest'] as const)('excludes closed edges in %s mode', (mode) => {
    expect(edgeCost(road, mode, { closed: true })).toBe(Number.POSITIVE_INFINITY);
  });

  it.each([
    { congestionMultiplier: 0.99 },
    { incidentMultiplier: 0 },
    { congestionMultiplier: Number.NaN },
    { incidentMultiplier: Number.POSITIVE_INFINITY },
  ])('rejects the invalid multiplier %o', (condition) => {
    expect(() => travelTimeS(road, condition)).toThrow(RangeError);
  });
});

describe('heuristic (PLAN.md section 1A)', () => {
  const graph = graphOf(
    [at(1, 0, 0), at(2, 3, 4)],
    [
      { id: 1, from: 1, to: 2, speedLimitKmh: 36 },
      { id: 2, from: 2, to: 1, speedLimitKmh: 72 },
    ],
  );
  const straight = haversineM(graph.nodeAt(0), graph.nodeAt(1));

  it('is straight-line distance in shortest mode', () => {
    expect(createHeuristic(graph, 1, 'shortest')(0)).toBeCloseTo(straight, 9);
  });

  it('divides by the fastest speed on the network in fastest mode', () => {
    expect(createHeuristic(graph, 1, 'fastest')(0)).toBeCloseTo(straight / 20, 9);
  });

  it('is zero at the goal', () => {
    expect(createHeuristic(graph, 1, 'fastest')(1)).toBe(0);
  });

  it('is zero on a graph without edges', () => {
    const empty = createGraph([a, b], []);
    expect(createHeuristic(empty, 1, 'fastest')(0)).toBe(0);
  });
});
