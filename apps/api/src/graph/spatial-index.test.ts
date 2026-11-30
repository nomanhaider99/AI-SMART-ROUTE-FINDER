import { haversineM, type GraphNode, type LatLng } from '@trf/routing-core';
import { describe, expect, it } from 'vitest';
import { createSpatialIndex } from './spatial-index';

/** Deterministic pseudo-random numbers in [0, 1). */
function sequence(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 48_271) % 2_147_483_647;
    return state / 2_147_483_647;
  };
}

const random = sequence(42);
const randomPoint = (spread: number): LatLng => ({
  lat: 24.87 + (random() - 0.5) * spread,
  lng: 67.06 + (random() - 0.5) * spread,
});

const nodes: GraphNode[] = Array.from({ length: 800 }, (_, id) => ({ id, ...randomPoint(0.2) }));
const index = createSpatialIndex(nodes);

const bruteForce = (point: LatLng, maxDistanceM: number) =>
  nodes
    .map((node) => ({ node, distanceM: haversineM(point, node) }))
    .filter((candidate) => candidate.distanceM <= maxDistanceM)
    .sort((a, b) => a.distanceM - b.distanceM || a.node.id - b.node.id)[0];

describe('createSpatialIndex', () => {
  it.each([50, 400, 2000, 20_000])('matches a full scan within %i m', (maxDistanceM) => {
    for (let i = 0; i < 500; i++) {
      // Some points fall well outside the area covered by nodes.
      const point = randomPoint(0.4);
      expect(index.nearest(point, maxDistanceM)?.node.id).toBe(
        bruteForce(point, maxDistanceM)?.node.id,
      );
    }
  });

  it.each([
    { lat: 0, lng: 0 },
    { lat: 90, lng: 67 },
    { lat: -90, lng: -180 },
    { lat: 24.87, lng: 120 },
  ])('returns nothing quickly for the far-away point %o', (point) => {
    expect(index.nearest(point, 2000)).toBeUndefined();
  });

  it('breaks ties by node id', () => {
    const twins = createSpatialIndex([
      { id: 9, lat: 24.9, lng: 67 },
      { id: 3, lat: 24.9, lng: 67 },
    ]);
    expect(twins.nearest({ lat: 24.9, lng: 67 }, 10)?.node.id).toBe(3);
  });

  it('handles an empty index', () => {
    expect(createSpatialIndex([]).nearest({ lat: 24.9, lng: 67 }, 2000)).toBeUndefined();
  });
});
