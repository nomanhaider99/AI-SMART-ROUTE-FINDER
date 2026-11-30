import { ROAD_TYPES } from '@trf/shared';
import { describe, expect, it } from 'vitest';
import { buildTrafficProfiles } from './traffic-profiles';

const rows = buildTrafficProfiles();

describe('buildTrafficProfiles', () => {
  it('has exactly one row per road type and hour', () => {
    expect(rows).toHaveLength(ROAD_TYPES.length * 24);
    expect(new Set(rows.map((r) => `${r.roadType}:${r.hourOfDay}`)).size).toBe(rows.length);
  });

  it('never goes below 1.0, as heuristic consistency requires', () => {
    expect(rows.every((row) => row.multiplier >= 1)).toBe(true);
  });

  it.each(ROAD_TYPES)('has morning and evening rush peaks for %s', (roadType) => {
    const hourly = rows.filter((r) => r.roadType === roadType).map((r) => r.multiplier);
    const at = (hour: number) => hourly[hour] ?? Number.NaN;
    for (const peak of [8, 18]) {
      expect(at(peak)).toBe(Math.max(...hourly));
      expect(at(peak)).toBeGreaterThan(at(peak - 2));
      expect(at(peak)).toBeGreaterThan(at(peak + 2));
    }
    expect(at(3)).toBe(1);
  });
});
