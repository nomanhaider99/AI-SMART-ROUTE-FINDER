/** Saved routes, query history, place search and node actions. */
import { z } from 'zod';
import { queryNumber, timestampSchema } from './common';
import { ALGORITHMS, QUERY_ALGORITHMS, ROAD_TYPES, ROUTE_MODES } from './domain';
import { latLngSchema } from './route';

export const MAX_SAVED_ROUTES = 100;

export const createSavedRouteSchema = z.strictObject({
  name: z.string().trim().min(1).max(80),
  start: latLngSchema,
  end: latLngSchema,
  preferredAlgorithm: z.enum(ALGORITHMS),
  mode: z.enum(ROUTE_MODES),
});
export type CreateSavedRouteRequest = z.infer<typeof createSavedRouteSchema>;

export const savedRouteSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  start: latLngSchema,
  end: latLngSchema,
  preferredAlgorithm: z.enum(ALGORITHMS),
  mode: z.enum(ROUTE_MODES),
});
export type SavedRoute = z.infer<typeof savedRouteSchema>;
export const savedRouteResponseSchema = z.object({ savedRoute: savedRouteSchema });
export const savedRouteListResponseSchema = z.object({ savedRoutes: z.array(savedRouteSchema) });

export const historyQuerySchema = z.object({
  limit: queryNumber(1, 50).pipe(z.number().int()).default(20),
  offset: queryNumber(0, 100_000).pipe(z.number().int()).default(0),
});

export const historyItemSchema = z.object({
  queryId: z.number().int(),
  createdAt: z.iso.datetime(),
  departureTime: z.iso.datetime(),
  algorithm: z.enum(QUERY_ALGORITHMS),
  mode: z.enum(ROUTE_MODES),
  start: latLngSchema,
  end: latLngSchema,
  runs: z.array(
    z.object({
      algorithm: z.enum(ALGORITHMS),
      found: z.boolean(),
      cost: z.number().nullable(),
      distanceM: z.number().nullable(),
      nodesExpanded: z.number().int(),
      runtimeMs: z.number(),
    }),
  ),
});
export type HistoryItem = z.infer<typeof historyItemSchema>;
export const historyResponseSchema = z.object({
  items: z.array(historyItemSchema),
  total: z.number().int(),
});

export const searchQuerySchema = z.object({ q: z.string().trim().min(2).max(80) });

export const placeSchema = z.object({
  label: z.string(),
  detail: z.string(),
  lat: z.number(),
  lng: z.number(),
  source: z.enum(['street', 'osm', 'place']),
});
export type Place = z.infer<typeof placeSchema>;
export const placeListResponseSchema = z.object({ places: z.array(placeSchema) });

export const nodeActionsQuerySchema = z.object({
  /** Which closures apply. Defaults to now. */
  time: timestampSchema.optional(),
});

/** The actions of section 1A available in one state: the node's outgoing edges. */
export const nodeActionsResponseSchema = z.object({
  node: z.object({ id: z.number().int(), lat: z.number(), lng: z.number() }),
  actions: z.array(
    z.object({
      edgeId: z.number().int(),
      toNodeId: z.number().int(),
      roadName: z.string().nullable(),
      roadType: z.enum(ROAD_TYPES),
      lengthM: z.number(),
      closed: z.boolean(),
    }),
  ),
  /** Actions that are not closed. */
  availableCount: z.number().int(),
  /** The speed the time heuristic divides by. */
  maxSpeedKmh: z.number(),
});
export type NodeActionsResponse = z.infer<typeof nodeActionsResponseSchema>;
