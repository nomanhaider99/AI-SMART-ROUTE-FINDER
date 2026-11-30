import { describe, expect, it } from 'vitest';
import { EARTH_RADIUS_M, haversineM, polylineLengthM } from './geo';

describe('haversineM', () => {
  it('is zero for identical points', () => {
    expect(haversineM({ lat: 24.86, lng: 67.01 }, { lat: 24.86, lng: 67.01 })).toBe(0);
  });

  it('matches the arc length of one degree of latitude', () => {
    const distance = haversineM({ lat: 24, lng: 67 }, { lat: 25, lng: 67 });
    expect(distance).toBeCloseTo((EARTH_RADIUS_M * Math.PI) / 180, 6);
  });

  it('is symmetric', () => {
    const a = { lat: 24.81, lng: 67.03 };
    const b = { lat: 24.92, lng: 67.09 };
    expect(haversineM(a, b)).toBeCloseTo(haversineM(b, a), 9);
  });
});

describe('polylineLengthM', () => {
  it('is zero for empty and single-point lines', () => {
    expect(polylineLengthM([])).toBe(0);
    expect(polylineLengthM([{ lat: 24.86, lng: 67.01 }])).toBe(0);
  });

  it('sums the segments of a bent line', () => {
    const points = [
      { lat: 24.86, lng: 67.01 },
      { lat: 24.87, lng: 67.01 },
      { lat: 24.87, lng: 67.02 },
    ] as const;
    const expected = haversineM(points[0], points[1]) + haversineM(points[1], points[2]);
    expect(polylineLengthM(points)).toBeCloseTo(expected, 9);
  });

  it('is never shorter than the straight line between its ends', () => {
    const points = Array.from({ length: 50 }, (_, i) => ({
      lat: 24.8 + i * 0.0001,
      lng: 67 + i * 0.0001,
    }));
    const first = points[0];
    const last = points.at(-1);
    if (!first || !last) throw new Error('fixture is empty');
    expect(polylineLengthM(points)).toBeGreaterThanOrEqual(haversineM(first, last));
  });
});
