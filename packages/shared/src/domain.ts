/** Drivable OSM `highway` values kept by the importer. */
export const ROAD_TYPES = [
  'motorway',
  'motorway_link',
  'trunk',
  'trunk_link',
  'primary',
  'primary_link',
  'secondary',
  'secondary_link',
  'tertiary',
  'tertiary_link',
  'unclassified',
  'residential',
  'living_street',
  'road',
] as const;
export type RoadType = (typeof ROAD_TYPES)[number];

export const USER_ROLES = ['user', 'admin'] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const CONGESTION_LEVELS = ['free', 'light', 'moderate', 'heavy', 'standstill'] as const;
export type CongestionLevel = (typeof CONGESTION_LEVELS)[number];

export const INCIDENT_TYPES = ['closure', 'accident', 'roadwork'] as const;
export type IncidentType = (typeof INCIDENT_TYPES)[number];

export const ALGORITHMS = ['bfs', 'dfs', 'ucs', 'greedy', 'astar'] as const;
export type Algorithm = (typeof ALGORITHMS)[number];

/** What a route query asked for: one algorithm, or a comparison of all of them. */
export const QUERY_ALGORITHMS = [...ALGORITHMS, 'compare'] as const;
export type QueryAlgorithm = (typeof QUERY_ALGORITHMS)[number];

/** Traffic situations an admin can force on live traffic. `normal` clears it. */
export const TRAFFIC_SCENARIOS = ['normal', 'rush_hour', 'major_event', 'night'] as const;
export type TrafficScenario = (typeof TRAFFIC_SCENARIOS)[number];

export const ROUTE_MODES = ['fastest', 'shortest'] as const;
export type RouteMode = (typeof ROUTE_MODES)[number];

export const STOP_REASONS = ['goal', 'unreachable', 'expansion-cap'] as const;
export type StopReason = (typeof STOP_REASONS)[number];
