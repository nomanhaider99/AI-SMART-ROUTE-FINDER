import { z } from 'zod';
import { geometrySchema, idParamsSchema, queryNumber, timestampSchema } from './common';
import { ALGORITHMS, ROUTE_MODES, STOP_REASONS } from './domain';

export const latLngSchema = z.strictObject({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
});
export type LatLngInput = z.infer<typeof latLngSchema>;

export const nearestNodeQuerySchema = z.object({
  lat: queryNumber(-90, 90),
  lng: queryNumber(-180, 180),
});

export const snappedPointSchema = z.object({
  nodeId: z.number().int(),
  lat: z.number(),
  lng: z.number(),
  /** Distance from the requested point to this node. */
  snapDistanceM: z.number().nonnegative(),
});
export type SnappedPoint = z.infer<typeof snappedPointSchema>;

const routeQueryShape = {
  start: latLngSchema,
  end: latLngSchema,
  mode: z.enum(ROUTE_MODES).default('fastest'),
  /** ISO 8601 with an offset, e.g. 2026-12-01T08:30:00+05:00. Defaults to now. */
  departureTime: timestampSchema.optional(),
};

export const routeRequestSchema = z.strictObject({
  ...routeQueryShape,
  algorithm: z.enum(ALGORITHMS),
});
export type RouteRequest = z.infer<typeof routeRequestSchema>;

export const compareRequestSchema = z.strictObject(routeQueryShape);
export type CompareRequest = z.infer<typeof compareRequestSchema>;

export const traceParamsSchema = idParamsSchema;

export const traceQuerySchema = z.object({
  /** May be omitted when the query ran only one algorithm. */
  algorithm: z.enum(ALGORITHMS).optional(),
});

export const routeResultSchema = z.object({
  algorithm: z.enum(ALGORITHMS),
  found: z.boolean(),
  stopReason: z.enum(STOP_REASONS),
  /** In `costUnit`; null if no path was found (as are distance, duration and ETA). */
  cost: z.number().nullable(),
  costUnit: z.enum(['s', 'm']),
  distanceM: z.number().nullable(),
  /** Travel time along the path, in either mode. */
  durationS: z.number().nullable(),
  eta: z.iso.datetime().nullable(),
  nodesExpanded: z.number().int(),
  maxFrontier: z.number().int(),
  runtimeMs: z.number(),
  path: z.array(z.number().int()),
  pathEdgeIds: z.array(z.number().int()),
  /** The route polyline as [lat, lng] pairs. */
  geometry: geometrySchema,
});
export type RouteResult = z.infer<typeof routeResultSchema>;

const routeContextShape = {
  queryId: z.number().int(),
  mode: z.enum(ROUTE_MODES),
  departureTime: z.iso.datetime(),
  /** `live` for departures close to now, otherwise a forecast for that time. */
  trafficSource: z.enum(['live', 'forecast']),
  /** True if an identical recent search was reused (runtimes are from that run). */
  cached: z.boolean(),
  start: snappedPointSchema,
  end: snappedPointSchema,
};

export const routeResponseSchema = z.object({ ...routeContextShape, result: routeResultSchema });
export type RouteResponse = z.infer<typeof routeResponseSchema>;

export const compareResponseSchema = z.object({
  ...routeContextShape,
  results: z.array(routeResultSchema),
});
export type CompareResponse = z.infer<typeof compareResponseSchema>;

export const traceResponseSchema = z.object({
  queryId: z.number().int(),
  algorithm: z.enum(ALGORITHMS),
  nodesExpanded: z.number().int(),
  /** Node ids in the order they were expanded. */
  exploredOrder: z.array(z.number().int()),
  /** [lat, lng] of each explored node, in the same order, for the animation. */
  coordinates: z.array(z.tuple([z.number(), z.number()])),
});
export type TraceResponse = z.infer<typeof traceResponseSchema>;
