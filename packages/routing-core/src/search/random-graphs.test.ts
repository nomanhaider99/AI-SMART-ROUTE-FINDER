/**
 * Property tests on many random road networks. An independent Bellman-Ford
 * implementation is the oracle, so UCS and A* are not only compared to each other.
 */
import { describe, expect, it } from 'vitest';
import { edgeCost, type ConditionLookup, type EdgeCondition, type RouteMode } from '../cost';
import type { Graph, GraphEdge } from '../graph';
import { createHeuristic } from '../heuristic';
import { at, graphOf, randomSource, type RoadSpec } from '../test-support.test-util';
import { astar, SEARCH_ALGORITHMS, ucs } from './algorithms';

const GRAPHS = 400;
/** Relative floating-point tolerance for comparing summed costs. */
const TOLERANCE = 1e-9;

interface Case {
  graph: Graph;
  edges: GraphEdge[];
  conditions: ConditionLookup;
  start: number;
  goal: number;
}

function randomCase(seed: number): Case {
  const random = randomSource(seed);
  const integer = (below: number) => Math.floor(random() * below);
  const nodeCount = 2 + integer(40);
  const nodes = Array.from({ length: nodeCount }, (_, id) => at(id, random() * 50, random() * 50));

  const roads: RoadSpec[] = Array.from({ length: integer(nodeCount * 4) }, (_, id) => ({
    id,
    from: integer(nodeCount),
    to: integer(nodeCount),
    // Some roads are dead straight (detour 1), the tightest case for the heuristic.
    detour: random() < 0.3 ? 1 : 1 + random() * 3,
    speedLimitKmh: [15, 25, 40, 60, 100][integer(5)] ?? 40,
  }));
  const graph = graphOf(nodes, roads);

  const conditionById = new Map<number, EdgeCondition>();
  for (const { id } of roads) {
    if (random() < 0.1) conditionById.set(id, { closed: true });
    else if (random() < 0.5) {
      conditionById.set(id, {
        congestionMultiplier: 1 + random() * 3,
        incidentMultiplier: random() < 0.2 ? 1 + random() : 1,
      });
    }
  }

  return {
    graph,
    edges: roads.flatMap((road) => graph.edge(road.id) ?? []),
    conditions: (edge) => conditionById.get(edge.id),
    start: integer(nodeCount),
    goal: integer(nodeCount),
  };
}

/** Cheapest cost from `source` to every node (or to it, if `reverse`). */
function bellmanFord(
  { edges, conditions }: Case,
  source: number,
  mode: RouteMode,
  reverse = false,
): Map<number, number> {
  const best = new Map([[source, 0]]);
  for (let changed = true; changed;) {
    changed = false;
    for (const edge of edges) {
      const [from, to] = reverse ? [edge.to, edge.from] : [edge.from, edge.to];
      const candidate =
        (best.get(from) ?? Number.POSITIVE_INFINITY) + edgeCost(edge, mode, conditions(edge));
      if (candidate < (best.get(to) ?? Number.POSITIVE_INFINITY) - 1e-12) {
        best.set(to, candidate);
        changed = true;
      }
    }
  }
  return best;
}

const cases = Array.from({ length: GRAPHS }, (_, seed) => randomCase(seed + 1));

describe.each(['fastest', 'shortest'] as const)('random graphs, %s mode', (mode) => {
  it('the generator covers both reachable and unreachable goals', () => {
    const reachable = cases.filter((c) => bellmanFord(c, c.start, mode).has(c.goal)).length;
    expect(reachable).toBeGreaterThan(GRAPHS / 4);
    expect(GRAPHS - reachable).toBeGreaterThan(GRAPHS / 20);
  });

  it('UCS and A* both match the true cheapest cost', () => {
    for (const c of cases) {
      const expected = bellmanFord(c, c.start, mode).get(c.goal);
      const options = { mode, conditions: c.conditions };
      const blind = ucs(c.graph, c.start, c.goal, options);
      const informed = astar(c.graph, c.start, c.goal, options);

      expect(blind.found).toBe(expected !== undefined);
      expect(informed.found).toBe(expected !== undefined);
      if (expected === undefined) continue;
      const slack = TOLERANCE * Math.max(1, expected);
      expect(Math.abs(blind.cost - expected)).toBeLessThanOrEqual(slack);
      expect(Math.abs(informed.cost - blind.cost)).toBeLessThanOrEqual(slack);
    }
  });

  it('no algorithm beats the optimum, and all agree on reachability', () => {
    for (const c of cases) {
      const expected = bellmanFord(c, c.start, mode).get(c.goal);
      for (const search of Object.values(SEARCH_ALGORITHMS)) {
        const result = search(c.graph, c.start, c.goal, { mode, conditions: c.conditions });
        expect(result.found).toBe(expected !== undefined);
        if (expected !== undefined) {
          expect(result.cost).toBeGreaterThanOrEqual(expected * (1 - TOLERANCE));
        }
      }
    }
  });

  it('the heuristic is consistent on every edge: h(u) <= cost(u, v) + h(v)', () => {
    for (const c of cases) {
      const goalIndex = c.graph.indexOf(c.goal) ?? -1;
      const h = createHeuristic(c.graph, goalIndex, mode);
      for (const edge of c.edges) {
        const hFrom = h(c.graph.indexOf(edge.from) ?? -1);
        const hTo = h(c.graph.indexOf(edge.to) ?? -1);
        const step = edgeCost(edge, mode, c.conditions(edge));
        expect(hFrom).toBeLessThanOrEqual(step + hTo + TOLERANCE * Math.max(1, hFrom));
      }
    }
  });

  it('the heuristic is admissible: h(n) <= true cost from n to the goal', () => {
    for (const c of cases) {
      const toGoal = bellmanFord(c, c.goal, mode, true);
      const h = createHeuristic(c.graph, c.graph.indexOf(c.goal) ?? -1, mode);
      for (const [nodeId, trueCost] of toGoal) {
        expect(h(c.graph.indexOf(nodeId) ?? -1)).toBeLessThanOrEqual(
          trueCost + TOLERANCE * Math.max(1, trueCost),
        );
      }
    }
  });

  it('A* expands no more nodes than UCS in total', () => {
    let informed = 0;
    let blind = 0;
    for (const c of cases) {
      const options = { mode, conditions: c.conditions };
      informed += astar(c.graph, c.start, c.goal, options).nodesExpanded;
      blind += ucs(c.graph, c.start, c.goal, options).nodesExpanded;
    }
    expect(informed).toBeLessThan(blind);
  });
});
