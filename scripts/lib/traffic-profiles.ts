import { ROAD_TYPES, type RoadType } from '@trf/shared';

/**
 * City-wide demand per hour of day (Karachi time), from 0 (empty roads) to 1
 * (the busiest hour). Morning rush peaks at 08:00, evening rush at 18:00.
 */
// prettier-ignore
const HOURLY_DEMAND = [
  /* 00-05 */ 0, 0, 0, 0, 0, 0.05,
  /* 06-11 */ 0.2, 0.6, 1, 0.8, 0.45, 0.4,
  /* 12-17 */ 0.45, 0.55, 0.5, 0.45, 0.6, 0.85,
  /* 18-23 */ 1, 0.9, 0.65, 0.4, 0.2, 0.1,
] as const;

/**
 * Extra delay at peak demand. Arterial roads suffer most, so the best route can
 * differ between rush hour and night.
 */
const PEAK_DELAY: Record<RoadType, number> = {
  motorway: 0.8,
  motorway_link: 0.9,
  trunk: 1.4,
  trunk_link: 1.2,
  primary: 1.6,
  primary_link: 1.3,
  secondary: 1.3,
  secondary_link: 1.1,
  tertiary: 0.9,
  tertiary_link: 0.8,
  unclassified: 0.5,
  residential: 0.3,
  living_street: 0.2,
  road: 0.5,
};

export interface TrafficProfileRow {
  roadType: RoadType;
  hourOfDay: number;
  multiplier: number;
}

/** One row per road type and hour. Multipliers are never below 1.0 (PLAN.md 1A). */
export function buildTrafficProfiles(): TrafficProfileRow[] {
  return ROAD_TYPES.flatMap((roadType) =>
    HOURLY_DEMAND.map((demand, hourOfDay) => ({
      roadType,
      hourOfDay,
      multiplier: Math.round((1 + PEAK_DELAY[roadType] * demand) * 100) / 100,
    })),
  );
}
