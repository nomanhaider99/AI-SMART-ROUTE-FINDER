import { z } from 'zod';
import { geometrySchema, MAX_ID, timestampSchema } from './common';
import { INCIDENT_TYPES } from './domain';

export const DEFAULT_INCIDENT_MINUTES = 120;
export const MAX_INCIDENT_DAYS = 7;
export const MAX_INCIDENT_AHEAD_DAYS = 30;

export const createIncidentSchema = z.strictObject({
  edgeId: z.number().int().positive().max(MAX_ID),
  type: z.enum(INCIDENT_TYPES),
  bothDirections: z.boolean().default(true),
  /** Defaults to now. */
  startsAt: timestampSchema.optional(),
  /** Defaults to two hours after the start. */
  endsAt: timestampSchema.optional(),
});
export type CreateIncidentRequest = z.input<typeof createIncidentSchema>;

export const incidentSchema = z.object({
  id: z.number().int(),
  edgeId: z.number().int(),
  /** The reported edge, plus its opposite direction when both are affected. */
  affectedEdgeIds: z.array(z.number().int()),
  type: z.enum(INCIDENT_TYPES),
  bothDirections: z.boolean(),
  startsAt: z.iso.datetime(),
  endsAt: z.iso.datetime(),
  /** False once resolved or ended. */
  active: z.boolean(),
  roadName: z.string().nullable(),
  geometry: geometrySchema,
  mine: z.boolean(),
  canResolve: z.boolean(),
});
export type IncidentDto = z.infer<typeof incidentSchema>;

export const incidentResponseSchema = z.object({ incident: incidentSchema });
export const incidentListResponseSchema = z.object({ incidents: z.array(incidentSchema) });
