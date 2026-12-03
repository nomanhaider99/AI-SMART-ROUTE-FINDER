import {
  ALGORITHMS,
  CONGESTION_LEVELS,
  INCIDENT_TYPES,
  QUERY_ALGORITHMS,
  ROAD_TYPES,
  ROUTE_MODES,
  STOP_REASONS,
  USER_ROLES,
} from '@trf/shared';
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  serial,
  smallint,
  text,
  timestamp,
  unique,
} from 'drizzle-orm/pg-core';

export const userRoleEnum = pgEnum('user_role', USER_ROLES);
export const roadTypeEnum = pgEnum('road_type', ROAD_TYPES);
export const congestionLevelEnum = pgEnum('congestion_level', CONGESTION_LEVELS);
export const incidentTypeEnum = pgEnum('incident_type', INCIDENT_TYPES);
export const algorithmEnum = pgEnum('algorithm', ALGORITHMS);
export const queryAlgorithmEnum = pgEnum('query_algorithm', QUERY_ALGORITHMS);
export const routeModeEnum = pgEnum('route_mode', ROUTE_MODES);
export const stopReasonEnum = pgEnum('stop_reason', STOP_REASONS);

const timestamptz = (name: string) => timestamp(name, { withTimezone: true });

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  email: text('email').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  role: userRoleEnum('role').notNull().default('user'),
  createdAt: timestamptz('created_at').notNull().defaultNow(),
});

export const nodes = pgTable(
  'nodes',
  {
    id: serial('id').primaryKey(),
    osmId: bigint('osm_id', { mode: 'number' }).notNull().unique(),
    lat: doublePrecision('lat').notNull(),
    lng: doublePrecision('lng').notNull(),
  },
  (table) => [index('nodes_lat_lng_idx').on(table.lat, table.lng)],
);

/**
 * Named places (neighbourhoods, chowks, landmarks, shops...) imported from OpenStreetMap
 * for search. They are independent of the road graph: a place may lie outside it.
 */
export const places = pgTable('places', {
  id: serial('id').primaryKey(),
  /** For example "node/123": keeps re-imports from duplicating a place. */
  osmRef: text('osm_ref').notNull().unique(),
  /** The name shown in results. */
  name: text('name').notNull(),
  /** Every other spelling or language the place is known by. */
  altNames: text('alt_names').array().notNull(),
  kind: text('kind').notNull(),
  /** Shown under the name, for example "Mall · near Clifton". */
  detail: text('detail').notNull(),
  /** 1 (a cafe) to 10 (a city); breaks ties between equally good matches. */
  importance: smallint('importance').notNull(),
  lat: doublePrecision('lat').notNull(),
  lng: doublePrecision('lng').notNull(),
});

/** A polyline as [lat, lng] pairs, ordered from `from_node` to `to_node`. */
export type EdgeGeometry = [number, number][];

export const edges = pgTable(
  'edges',
  {
    id: serial('id').primaryKey(),
    fromNode: integer('from_node')
      .notNull()
      .references(() => nodes.id, { onDelete: 'cascade' }),
    toNode: integer('to_node')
      .notNull()
      .references(() => nodes.id, { onDelete: 'cascade' }),
    // Double precision: rounding a length down would break heuristic consistency.
    lengthM: doublePrecision('length_m').notNull(),
    roadType: roadTypeEnum('road_type').notNull(),
    speedLimitKmh: smallint('speed_limit_kmh').notNull(),
    name: text('name'),
    oneWay: boolean('one_way').notNull(),
    geometry: jsonb('geometry').$type<EdgeGeometry>().notNull(),
  },
  (table) => [
    index('edges_from_node_idx').on(table.fromNode),
    index('edges_to_node_idx').on(table.toNode),
    check('edges_length_positive', sql`${table.lengthM} > 0`),
    check('edges_speed_positive', sql`${table.speedLimitKmh} > 0`),
  ],
);

export const trafficProfiles = pgTable(
  'traffic_profiles',
  {
    id: serial('id').primaryKey(),
    roadType: roadTypeEnum('road_type').notNull(),
    hourOfDay: smallint('hour_of_day').notNull(),
    multiplier: doublePrecision('multiplier').notNull(),
  },
  (table) => [
    unique('traffic_profiles_road_type_hour_unique').on(table.roadType, table.hourOfDay),
    check('traffic_profiles_hour_range', sql`${table.hourOfDay} between 0 and 23`),
    check('traffic_profiles_multiplier_min', sql`${table.multiplier} >= 1`),
  ],
);

export const edgeTraffic = pgTable(
  'edge_traffic',
  {
    edgeId: integer('edge_id')
      .primaryKey()
      .references(() => edges.id, { onDelete: 'cascade' }),
    level: congestionLevelEnum('level').notNull(),
    multiplier: doublePrecision('multiplier').notNull(),
    updatedAt: timestamptz('updated_at').notNull().defaultNow(),
  },
  (table) => [check('edge_traffic_multiplier_min', sql`${table.multiplier} >= 1`)],
);

/** A single row recording when the live traffic state was last computed. */
export const trafficState = pgTable(
  'traffic_state',
  {
    id: smallint('id').primaryKey().default(1),
    provider: text('provider').notNull(),
    updatedAt: timestamptz('updated_at').notNull(),
    /** A scenario an admin forced, and when it ends. */
    scenario: text('scenario', { enum: ['rush_hour', 'major_event', 'night'] }),
    scenarioUntil: timestamptz('scenario_until'),
  },
  (table) => [check('traffic_state_single_row', sql`${table.id} = 1`)],
);

export const incidents = pgTable(
  'incidents',
  {
    id: serial('id').primaryKey(),
    edgeId: integer('edge_id')
      .notNull()
      .references(() => edges.id, { onDelete: 'cascade' }),
    type: incidentTypeEnum('type').notNull(),
    bothDirections: boolean('both_directions').notNull().default(true),
    reportedBy: integer('reported_by').references(() => users.id, { onDelete: 'set null' }),
    startsAt: timestamptz('starts_at').notNull().defaultNow(),
    endsAt: timestamptz('ends_at').notNull(),
    active: boolean('active').notNull().default(true),
  },
  (table) => [
    index('incidents_active_edge_idx').on(table.active, table.edgeId),
    check('incidents_time_order', sql`${table.endsAt} > ${table.startsAt}`),
  ],
);

export const routeQueries = pgTable(
  'route_queries',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
    startNode: integer('start_node')
      .notNull()
      .references(() => nodes.id, { onDelete: 'cascade' }),
    endNode: integer('end_node')
      .notNull()
      .references(() => nodes.id, { onDelete: 'cascade' }),
    algorithm: queryAlgorithmEnum('algorithm').notNull(),
    mode: routeModeEnum('mode').notNull(),
    departureTime: timestamptz('departure_time').notNull(),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (table) => [index('route_queries_user_created_idx').on(table.userId, table.createdAt)],
);

export const algorithmRuns = pgTable(
  'algorithm_runs',
  {
    id: serial('id').primaryKey(),
    queryId: integer('query_id')
      .notNull()
      .references(() => routeQueries.id, { onDelete: 'cascade' }),
    algorithm: algorithmEnum('algorithm').notNull(),
    found: boolean('found').notNull(),
    stopReason: stopReasonEnum('stop_reason').notNull(),
    // Null when no path was found.
    pathCost: doublePrecision('path_cost'),
    distanceM: doublePrecision('distance_m'),
    nodesExpanded: integer('nodes_expanded').notNull(),
    maxFrontier: integer('max_frontier').notNull(),
    runtimeMs: doublePrecision('runtime_ms').notNull(),
    path: jsonb('path').$type<number[]>().notNull(),
    pathEdgeIds: jsonb('path_edge_ids').$type<number[]>().notNull(),
    exploredOrder: jsonb('explored_order').$type<number[]>().notNull(),
  },
  // Also serves lookups by query_id alone (leftmost column).
  (table) => [unique('algorithm_runs_query_algorithm_unique').on(table.queryId, table.algorithm)],
);

export const savedRoutes = pgTable(
  'saved_routes',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    // Stored as coordinates, not node ids, so saved routes survive a re-import.
    startLat: doublePrecision('start_lat').notNull(),
    startLng: doublePrecision('start_lng').notNull(),
    endLat: doublePrecision('end_lat').notNull(),
    endLng: doublePrecision('end_lng').notNull(),
    preferredAlgorithm: algorithmEnum('preferred_algorithm').notNull(),
    mode: routeModeEnum('mode').notNull(),
  },
  (table) => [index('saved_routes_user_idx').on(table.userId)],
);
