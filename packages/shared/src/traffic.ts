import { z } from 'zod';
import { geometrySchema, queryNumber, timestampSchema } from './common';
import { CONGESTION_LEVELS, ROAD_TYPES, TRAFFIC_SCENARIOS } from './domain';

export const DEFAULT_TRAFFIC_LIMIT = 1500;
export const MAX_TRAFFIC_LIMIT = 3000;

/**
 * "west,south,east,north", the order Leaflet's `toBBoxString()` produces.
 * (OSM_BBOX in the importer uses south,west,north,east.)
 */
export const bboxQuerySchema = z
  .string()
  .max(200)
  .transform((value) => value.split(','))
  .pipe(
    z.tuple(
      [queryNumber(-180, 180), queryNumber(-90, 90), queryNumber(-180, 180), queryNumber(-90, 90)],
      { error: 'expected "west,south,east,north" in decimal degrees' },
    ),
  )
  .transform(([west, south, east, north]) => ({ west, south, east, north }))
  .refine((box) => box.west < box.east && box.south < box.north, {
    error: 'west must be left of east, and south below north',
  });
export type BoundingBoxInput = z.output<typeof bboxQuerySchema>;

export const trafficQuerySchema = z.object({
  bbox: bboxQuerySchema,
  /** Defaults to now. */
  time: timestampSchema.optional(),
  limit: queryNumber(1, MAX_TRAFFIC_LIMIT).pipe(z.number().int()).default(DEFAULT_TRAFFIC_LIMIT),
});

export const trafficEdgeSchema = z.object({
  edgeId: z.number().int(),
  roadType: z.enum(ROAD_TYPES),
  name: z.string().nullable(),
  oneWay: z.boolean(),
  level: z.enum(CONGESTION_LEVELS),
  /** Congestion multiplier. */
  multiplier: z.number().min(1),
  closed: z.boolean(),
  incidentMultiplier: z.number().min(1),
  geometry: geometrySchema,
});
export type TrafficEdge = z.infer<typeof trafficEdgeSchema>;

export const trafficResponseSchema = z.object({
  time: z.iso.datetime(),
  source: z.enum(['live', 'forecast']),
  /** A scenario an admin has forced on live traffic. */
  scenario: z.enum(TRAFFIC_SCENARIOS).nullable(),
  edges: z.array(trafficEdgeSchema),
  /** Roads in the box, including any left out by the limit. */
  total: z.number().int(),
  /** True if minor roads were left out; zoom in or raise the limit. */
  truncated: z.boolean(),
});
export type TrafficResponse = z.infer<typeof trafficResponseSchema>;
