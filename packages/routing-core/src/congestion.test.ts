import { describe, expect, it } from 'vitest';
import { CONGESTION_MULTIPLIERS, levelForSlowdown } from './congestion';
import { travelTimeS } from './cost';
import { createHeuristic } from './heuristic';
import { astar, ucs } from './search/algorithms';
import { at, graphOf, randomSource } from './test-support.test-util';

describe('congestion levels', () => {
  it('uses the multipliers from the plan', () => {
    expect(CONGESTION_MULTIPLIERS).toEqual({
      free: 1,
      light: 1.3,
      moderate: 1.8,
      heavy: 2.6,
      standstill: 4,
    });
  });

  it.each([
    [0.5, 'free'],
    [1, 'free'],
    [1.14, 'free'],
    [1.16, 'light'],
    [1.54, 'light'],
    [1.56, 'moderate'],
    [2.19, 'moderate'],
    [2.21, 'heavy'],
    [3.29, 'heavy'],
    [3.31, 'standstill'],
    [99, 'standstill'],
  ])('maps a slowdown of %f to %s', (slowdown, level) => {
    expect(levelForSlowdown(slowdown)).toBe(level);
  });

  it('keeps A* optimal and the heuristic admissible in both modes at every level', () => {
    const random = randomSource(99);
    const levels = Object.values(CONGESTION_MULTIPLIERS);
    // A 6 x 6 grid with two-way streets and random congestion on each.
    const nodes = Array.from({ length: 36 }, (_, id) => at(id, id % 6, Math.floor(id / 6)));
    const roads = nodes.flatMap(({ id }) =>
      [id % 6 < 5 ? id + 1 : -1, id < 30 ? id + 6 : -1]
        .filter((to) => to >= 0)
        .flatMap((to) => [
          { id: id * 100 + to, from: id, to },
          { id: to * 100 + id, from: to, to: id },
        ]),
    );
    const graph = graphOf(nodes, roads);

    for (let round = 0; round < 50; round++) {
      const multiplier = new Map(
        roads.map((r) => [r.id, levels[Math.floor(random() * levels.length)] ?? 1]),
      );
      const conditions = (edge: { id: number }) => ({
        congestionMultiplier: multiplier.get(edge.id) ?? 1,
      });
      for (const mode of ['fastest', 'shortest'] as const) {
        const optimal = ucs(graph, 0, 35, { mode, conditions });
        expect(astar(graph, 0, 35, { mode, conditions }).cost).toBeCloseTo(optimal.cost, 8);
        expect(createHeuristic(graph, 35, mode)(0)).toBeLessThanOrEqual(optimal.cost + 1e-8);
      }
    }
    const road = graph.edge(1);
    if (!road) throw new Error('missing road');
    expect(travelTimeS(road, { congestionMultiplier: 4 })).toBeCloseTo(4 * travelTimeS(road), 9);
  });
});
