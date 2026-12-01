/**
 * Simulated traffic. For each road:
 *
 *   slowdown = 1 + (profile - 1) * hotspot * jitter + surge
 *
 * - profile: the hourly multiplier for the road type, in Karachi time
 * - hotspot: 1 to 1.6, for major roads near the city centre
 * - jitter:  0.8 to 1.2
 * - surge:   an occasional extra delay on any road
 *
 * The slowdown is then rounded to the nearest congestion level. "Random" values
 * come from a hash of (seed, road, 15-minute slot), so the same departure time
 * always gives the same traffic. No term can push the slowdown below 1.0.
 */
import { haversineM, levelForSlowdown, type LatLng } from '@trf/routing-core';
import type { CongestionLevel, RoadType } from '@trf/shared';
import type { CongestionMap, ForcedScenario, TrafficProvider, TrafficRoad } from './provider';
import { hourInKarachi, jitterSlot } from './time';

/** Saddar, central Karachi. */
export const CITY_CENTRE: LatLng = { lat: 24.8556, lng: 67.0226 };
export const HOTSPOT_RADIUS_M = 5000;
const MAX_HOTSPOT_BOOST = 0.6;
const JITTER = 0.2;
const SURGE_CHANCE = 0.02;
const MIN_SURGE = 0.3;
const SURGE_RANGE = 0.7;

const MAJOR_ROADS: ReadonlySet<RoadType> = new Set([
  'motorway',
  'motorway_link',
  'trunk',
  'trunk_link',
  'primary',
  'primary_link',
  'secondary',
  'secondary_link',
]);

/** Multiplies the rush-hour delay: strongest at the centre, 1.0 at the radius. */
export function hotspotFactor(road: TrafficRoad, centre: LatLng = CITY_CENTRE): number {
  if (!MAJOR_ROADS.has(road.roadType)) return 1;
  const closeness = Math.max(0, 1 - haversineM(road.midpoint, centre) / HOTSPOT_RADIUS_M);
  return 1 + MAX_HOTSPOT_BOOST * closeness;
}

/** The hour whose profile a scenario uses; others keep the real hour. */
const SCENARIO_HOUR: Partial<Record<ForcedScenario, number>> = { rush_hour: 8, night: 3 };

/** Approximately the National Stadium, east of the centre. */
export const EVENT_VENUE: LatLng = { lat: 24.8964, lng: 67.0822 };
export const EVENT_RADIUS_M = 4000;
const MAX_EVENT_DELAY = 2.5;
const EVENT_CITYWIDE_DELAY = 0.3;

/**
 * Extra slowdown during a major event: heavy around the venue, fading to nothing
 * at the radius, plus a little on major roads everywhere.
 */
export function eventDelay(road: TrafficRoad): number {
  const closeness = Math.max(0, 1 - haversineM(road.midpoint, EVENT_VENUE) / EVENT_RADIUS_M);
  const citywide = MAJOR_ROADS.has(road.roadType) ? EVENT_CITYWIDE_DELAY : 0;
  return MAX_EVENT_DELAY * closeness + citywide;
}

/** A repeatable pseudo-random number in [0, 1). */
export function seededRandom(...values: number[]): number {
  let hash = 0x811c9dc5;
  for (const value of values) {
    hash = Math.imul(hash ^ (value | 0), 0x01000193);
    hash = Math.imul(hash ^ (hash >>> 15), 0x85ebca6b);
    hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2ae35);
    hash ^= hash >>> 16;
  }
  return (hash >>> 0) / 4_294_967_296;
}

/** Hourly multipliers by road type: `profiles.get(roadType)[hour]`. */
export type TrafficProfiles = ReadonlyMap<RoadType, readonly number[]>;

export interface SimulatorOptions {
  loadProfiles: () => Promise<TrafficProfiles>;
  seed: number;
  centre?: LatLng;
}

export function createSimulatedTrafficProvider({
  loadProfiles,
  seed,
  centre = CITY_CENTRE,
}: SimulatorOptions): TrafficProvider {
  return {
    name: 'simulator',
    async getCongestion(
      time: Date,
      roads: readonly TrafficRoad[],
      scenario?: ForcedScenario,
    ): Promise<CongestionMap> {
      const profiles = await loadProfiles();
      if (profiles.size === 0) {
        throw new Error('No traffic profiles found. Run npm run seed.');
      }
      const hour = (scenario && SCENARIO_HOUR[scenario]) ?? hourInKarachi(time);
      const slot = jitterSlot(time);
      const congestion = new Map<number, CongestionLevel>();

      for (const road of roads) {
        const profile = profiles.get(road.roadType)?.[hour] ?? 1;
        const jitter = 1 + JITTER * (2 * seededRandom(seed, road.id, slot, 1) - 1);
        const surge =
          seededRandom(seed, road.id, slot, 2) < SURGE_CHANCE
            ? MIN_SURGE + SURGE_RANGE * seededRandom(seed, road.id, slot, 3)
            : 0;
        const delay = Math.max(0, profile - 1);
        const event = scenario === 'major_event' ? eventDelay(road) : 0;
        const level = levelForSlowdown(
          1 + delay * hotspotFactor(road, centre) * jitter + surge + event,
        );
        if (level !== 'free') congestion.set(road.id, level);
      }
      return congestion;
    },
  };
}
