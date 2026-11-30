import { describe, expect, it } from 'vitest';
import { travelTimeS, type ConditionLookup } from '../cost';
import { haversineM } from '../geo';
import type { Graph } from '../graph';
import { at, graphOf } from '../test-support.test-util';
import { astar, bfs, dfs, greedy, SEARCH_ALGORITHMS, ucs } from './algorithms';
import { UnknownNodeError } from './engine';
import type { AlgorithmName } from './types';

const NAMES = Object.keys(SEARCH_ALGORITHMS) as AlgorithmName[];
const fastest = { mode: 'fastest' } as const;
const shortest = { mode: 'shortest' } as const;

const lengthOf = (graph: Graph, edgeIds: number[]): number =>
  edgeIds.reduce((sum, id) => sum + (graph.edge(id)?.lengthM ?? Number.NaN), 0);

/**
 * A trap. Start 1, goal 4. Node 2 is almost next to the goal, but the road from
 * it to the goal is a very long loop. The way through node 3 starts further from
 * the goal and is far shorter.
 *
 *        3
 *      /   \
 *    1 ----- 2 ~~~~~ 4
 */
const trap = graphOf(
  [at(1, 0, 0), at(2, 9, 0), at(3, 5, 4), at(4, 10, 0)],
  [
    { id: 12, from: 1, to: 2 },
    { id: 24, from: 2, to: 4, detour: 20 },
    { id: 13, from: 1, to: 3 },
    { id: 34, from: 3, to: 4 },
  ],
);
const SHORT_WAY = [13, 34];
const TRAP_WAY = [12, 24];

describe.each([
  ['shortest', shortest],
  ['fastest', fastest],
] as const)('the trap graph in %s mode', (_label, options) => {
  const costOf = (edgeIds: number[]) =>
    options.mode === 'shortest'
      ? lengthOf(trap, edgeIds)
      : edgeIds.reduce((sum, id) => {
          const edge = trap.edge(id);
          return sum + (edge ? travelTimeS(edge) : Number.NaN);
        }, 0);

  const optimal = costOf(SHORT_WAY);

  it.each([
    ['ucs', ucs],
    ['astar', astar],
  ])('%s finds the optimal path', (_name, algorithm) => {
    const result = algorithm(trap, 1, 4, options);
    expect(result.path).toEqual([1, 3, 4]);
    expect(result.pathEdgeIds).toEqual(SHORT_WAY);
    expect(result.cost).toBeCloseTo(optimal, 9);
    expect(result.distanceM).toBeCloseTo(lengthOf(trap, SHORT_WAY), 9);
  });

  it.each([
    ['greedy', greedy],
    ['dfs', dfs],
  ])('%s is provably not optimal', (_name, algorithm) => {
    const result = algorithm(trap, 1, 4, options);
    expect(result.path).toEqual([1, 2, 4]);
    expect(result.cost).toBeCloseTo(costOf(TRAP_WAY), 9);
    expect(result.cost).toBeGreaterThan(2 * optimal);
  });
});

describe('BFS', () => {
  /** One long direct road, or three short ones. */
  const graph = graphOf(
    [at(1, 0, 0), at(2, 1, 0), at(3, 2, 0), at(4, 3, 0)],
    [
      { id: 14, from: 1, to: 4, detour: 10 },
      { id: 12, from: 1, to: 2 },
      { id: 23, from: 2, to: 3 },
      { id: 34, from: 3, to: 4 },
    ],
  );

  it('takes the fewest road segments even when that costs more', () => {
    const result = bfs(graph, 1, 4, shortest);
    expect(result.pathEdgeIds).toEqual([14]);
    expect(result.cost).toBeGreaterThan(ucs(graph, 1, 4, shortest).cost);
  });

  it('applies the goal test on expansion, not on discovery', () => {
    // Node 4 is discovered while expanding node 1, but node 2 is expanded first.
    expect(bfs(graph, 1, 4, shortest).exploredOrder).toEqual([1, 2, 4]);
  });
});

describe('DFS', () => {
  const tree = graphOf(
    [at(1, 0, 0), at(2, 1, 1), at(3, 1, -1), at(4, 2, 1), at(5, 2, -1), at(6, 9, 0)],
    [
      { id: 12, from: 1, to: 2 },
      { id: 13, from: 1, to: 3 },
      { id: 24, from: 2, to: 4 },
      { id: 35, from: 3, to: 5 },
      { id: 56, from: 5, to: 6 },
    ],
  );

  it('explores depth first, lowest neighbour id first', () => {
    expect(dfs(tree, 1, 6, shortest).exploredOrder).toEqual([1, 2, 4, 3, 5, 6]);
  });

  it('records the parent that was actually followed', () => {
    // 3 is first seen from 1, but depth-first order reaches it through 2.
    const graph = graphOf(
      [at(1, 0, 0), at(2, 1, 0), at(3, 2, 0)],
      [
        { id: 12, from: 1, to: 2 },
        { id: 13, from: 1, to: 3 },
        { id: 23, from: 2, to: 3 },
      ],
    );
    expect(dfs(graph, 1, 3, shortest).path).toEqual([1, 2, 3]);
  });

  it('stops at the expansion cap and says so', () => {
    const result = dfs(tree, 1, 6, { ...shortest, maxExpansions: 3 });
    expect(result).toMatchObject({
      found: false,
      stopReason: 'expansion-cap',
      nodesExpanded: 3,
      path: [],
      pathEdgeIds: [],
      cost: Number.POSITIVE_INFINITY,
      distanceM: Number.POSITIVE_INFINITY,
    });
  });

  it('can reach the goal with exactly the cap', () => {
    expect(dfs(tree, 1, 6, { ...shortest, maxExpansions: 6 }).stopReason).toBe('goal');
  });

  it('does not overflow the stack on a very long road', () => {
    const size = 100_000;
    const nodes = Array.from({ length: size }, (_, i) => at(i, i / 1000, 0));
    const graph = graphOf(
      nodes,
      Array.from({ length: size - 1 }, (_, i) => ({ id: i, from: i, to: i + 1, detour: 1.001 })),
    );
    expect(dfs(graph, 0, size - 1, shortest).nodesExpanded).toBe(size);
  });
});

describe('UCS and A*', () => {
  it('replace a path when a cheaper one is found later', () => {
    // 3 is first reached directly (expensive), then more cheaply through 2.
    const graph = graphOf(
      [at(1, 0, 0), at(2, 1, 0), at(3, 2, 0), at(4, 3, 0)],
      [
        { id: 13, from: 1, to: 3, detour: 5 },
        { id: 12, from: 1, to: 2 },
        { id: 23, from: 2, to: 3 },
        { id: 34, from: 3, to: 4 },
      ],
    );
    for (const algorithm of [ucs, astar]) {
      expect(algorithm(graph, 1, 4, shortest).path).toEqual([1, 2, 3, 4]);
    }
  });

  it('pick the cheaper of two parallel roads and report which one', () => {
    const graph = graphOf(
      [at(1, 0, 0), at(2, 1, 0)],
      [
        { id: 1, from: 1, to: 2, detour: 3 },
        { id: 2, from: 1, to: 2, detour: 1.5 },
      ],
    );
    for (const algorithm of [ucs, astar]) {
      expect(algorithm(graph, 1, 2, shortest).pathEdgeIds).toEqual([2]);
    }
  });

  it('prefer a faster road in fastest mode and a shorter one in shortest mode', () => {
    const graph = graphOf(
      [at(1, 0, 0), at(2, 5, 0)],
      [
        { id: 1, from: 1, to: 2, speedLimitKmh: 20 },
        { id: 2, from: 1, to: 2, detour: 1.5, speedLimitKmh: 80 },
      ],
    );
    expect(astar(graph, 1, 2, fastest).pathEdgeIds).toEqual([2]);
    expect(astar(graph, 1, 2, shortest).pathEdgeIds).toEqual([1]);
  });

  it('A* expands fewer nodes than UCS when the heuristic points the way', () => {
    // A straight road east from the start, plus a long dead-end road west.
    const nodes = Array.from({ length: 21 }, (_, i) => at(i, i - 10, 0));
    const roads = nodes.slice(1).flatMap((node, i) => [
      { id: 2 * i, from: i, to: node.id },
      { id: 2 * i + 1, from: node.id, to: i },
    ]);
    const graph = graphOf(nodes, roads);
    const informed = astar(graph, 10, 20, shortest);
    const blind = ucs(graph, 10, 20, shortest);
    expect(informed.cost).toBeCloseTo(blind.cost, 9);
    expect(informed.nodesExpanded).toBe(11);
    expect(blind.nodesExpanded).toBeGreaterThan(informed.nodesExpanded);
  });
});

describe.each(NAMES)('%s: shared behaviour', (name) => {
  const search = SEARCH_ALGORITHMS[name];

  it('handles start == goal with an empty action sequence', () => {
    expect(search(trap, 1, 1, fastest)).toMatchObject({
      found: true,
      stopReason: 'goal',
      path: [1],
      pathEdgeIds: [],
      cost: 0,
      distanceM: 0,
      nodesExpanded: 1,
      maxFrontier: 1,
      exploredOrder: [1],
    });
  });

  it('reports an unreachable goal after exhausting the reachable nodes', () => {
    // 3 and 4 can only be left, never entered, from 1 and 2.
    const graph = graphOf(
      [at(1, 0, 0), at(2, 1, 0), at(3, 5, 0), at(4, 6, 0)],
      [
        { id: 12, from: 1, to: 2 },
        { id: 21, from: 2, to: 1 },
        { id: 34, from: 3, to: 4 },
        { id: 31, from: 3, to: 1 },
      ],
    );
    const result = search(graph, 1, 4, fastest);
    expect(result).toMatchObject({
      found: false,
      stopReason: 'unreachable',
      path: [],
      pathEdgeIds: [],
      cost: Number.POSITIVE_INFINITY,
      distanceM: Number.POSITIVE_INFINITY,
    });
    expect([...result.exploredOrder].sort()).toEqual([1, 2]);
  });

  it('never uses a closed edge', () => {
    const closed =
      (id: number): ConditionLookup =>
      (edge) =>
        edge.id === id ? { closed: true } : undefined;
    expect(search(trap, 1, 4, { ...fastest, conditions: closed(34) }).pathEdgeIds).toEqual(
      TRAP_WAY,
    );
    expect(search(trap, 1, 4, { ...fastest, conditions: closed(24) }).pathEdgeIds).toEqual(
      SHORT_WAY,
    );
    const both: ConditionLookup = (edge) => ({ closed: edge.id === 24 || edge.id === 34 });
    expect(search(trap, 1, 4, { ...fastest, conditions: both }).found).toBe(false);
  });

  it('returns a connected path whose cost and length match its edges', () => {
    const result = search(trap, 1, 4, fastest);
    let current = 1;
    let time = 0;
    for (const id of result.pathEdgeIds) {
      const edge = trap.edge(id);
      if (!edge) throw new Error('unknown edge in path');
      expect(edge.from).toBe(current);
      current = edge.to;
      time += travelTimeS(edge);
    }
    expect(current).toBe(4);
    expect(result.cost).toBeCloseTo(time, 9);
    expect(result.distanceM).toBeCloseTo(lengthOf(trap, result.pathEdgeIds), 9);
    expect(result.nodesExpanded).toBe(result.exploredOrder.length);
    expect(new Set(result.exploredOrder).size).toBe(result.exploredOrder.length);
  });

  it('breaks ties the same way whatever order the input is in', () => {
    // A symmetric diamond: both ways cost the same.
    const nodes = [at(1, 0, 0), at(2, 1, 1), at(3, 1, -1), at(4, 2, 0)];
    const roads = [
      { id: 12, from: 1, to: 2 },
      { id: 13, from: 1, to: 3 },
      { id: 24, from: 2, to: 4 },
      { id: 34, from: 3, to: 4 },
    ];
    const forward = search(graphOf(nodes, roads), 1, 4, shortest);
    const reversed = search(graphOf([...nodes].reverse(), [...roads].reverse()), 1, 4, shortest);
    expect(reversed.path).toEqual(forward.path);
    expect(reversed.exploredOrder).toEqual(forward.exploredOrder);
  });

  it('measures runtime with the injected clock', () => {
    let now = 100;
    const clock = () => (now += 5);
    expect(search(trap, 1, 4, { ...fastest, clock }).runtimeMs).toBe(5);
  });

  it('rejects unknown node ids', () => {
    expect(() => search(trap, 99, 4, fastest)).toThrow(UnknownNodeError);
    expect(() => search(trap, 1, 99, fastest)).toThrow(UnknownNodeError);
  });
});

describe('maxFrontier', () => {
  it('counts distinct waiting nodes, not duplicate queue entries', () => {
    // Node 4 gets a cheaper path twice, so its heap holds several entries.
    const graph = graphOf(
      [at(1, 0, 0), at(2, 1, 0), at(3, 2, 0), at(4, 3, 0)],
      [
        { id: 14, from: 1, to: 4, detour: 9 },
        { id: 12, from: 1, to: 2 },
        { id: 24, from: 2, to: 4, detour: 4 },
        { id: 23, from: 2, to: 3 },
        { id: 34, from: 3, to: 4 },
      ],
    );
    expect(ucs(graph, 1, 4, shortest).maxFrontier).toBe(2);
  });

  it('is the widest point of a star', () => {
    const graph = graphOf(
      [at(0, 0, 0), at(1, 1, 0), at(2, 0, 1), at(3, -1, 0), at(4, 0, -1)],
      [1, 2, 3, 4].map((id) => ({ id, from: 0, to: id })),
    );
    for (const name of NAMES) {
      expect(SEARCH_ALGORITHMS[name](graph, 0, 4, shortest).maxFrontier).toBe(4);
    }
    expect(haversineM(graph.nodeAt(0), graph.nodeAt(1))).toBeGreaterThan(0);
  });
});
