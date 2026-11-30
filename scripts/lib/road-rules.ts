import { ROAD_TYPES, type RoadType } from '@trf/shared';

export const DEFAULT_SPEED_KMH: Record<RoadType, number> = {
  motorway: 100,
  motorway_link: 50,
  trunk: 70,
  trunk_link: 40,
  primary: 60,
  primary_link: 40,
  secondary: 50,
  secondary_link: 35,
  tertiary: 40,
  tertiary_link: 30,
  unclassified: 30,
  residential: 25,
  living_street: 15,
  road: 30,
};

const isRoadType = (value: string | undefined): value is RoadType =>
  (ROAD_TYPES as readonly (string | undefined)[]).includes(value);

/** `forward` follows the way's node order; `backward` runs against it. */
export type Direction = 'both' | 'forward' | 'backward';

export interface DrivableRoad {
  roadType: RoadType;
  direction: Direction;
  name: string | null;
}

type Tags = Readonly<Record<string, string>>;

const BLOCKED_ACCESS = new Set(['no', 'private']);

/** The most specific access tag wins, as in OSM's access hierarchy. */
const isClosedToCars = (tags: Tags): boolean => {
  const access = tags.motorcar ?? tags.motor_vehicle ?? tags.vehicle ?? tags.access;
  return access !== undefined && BLOCKED_ACCESS.has(access);
};

function directionOf(tags: Tags, roadType: RoadType): Direction | null {
  const oneway = tags.oneway;
  switch (oneway) {
    case 'yes':
    case 'true':
    case '1':
      return 'forward';
    case '-1':
    case 'reverse':
      return 'backward';
    case 'no':
    case 'false':
    case '0':
      return 'both';
    case 'reversible':
    case 'alternating':
      // The legal direction depends on the time of day, which is not modelled.
      return null;
    default: {
      const junction = tags.junction;
      const impliedOneWay =
        roadType === 'motorway' || junction === 'roundabout' || junction === 'circular';
      return impliedOneWay ? 'forward' : 'both';
    }
  }
}

/** Returns `null` for ways a private car may not drive on. */
export function classifyWay(tags: Tags): DrivableRoad | null {
  const roadType = tags.highway;
  if (!isRoadType(roadType) || tags.area === 'yes' || isClosedToCars(tags)) return null;
  const direction = directionOf(tags, roadType);
  if (direction === null) return null;
  const name = tags['name:en'] ?? tags.name ?? tags.ref ?? null;
  return { roadType, direction, name };
}
