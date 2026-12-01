/** Admin dashboard: usage statistics, incident moderation and traffic scenarios. */
import { z } from 'zod';
import { ALGORITHMS, INCIDENT_TYPES, ROUTE_MODES, TRAFFIC_SCENARIOS } from './domain';

export const adminStatsResponseSchema = z.object({
  totals: z.object({
    queries: z.number().int(),
    queriesLast24h: z.number().int(),
    comparisons: z.number().int(),
    users: z.number().int(),
    savedRoutes: z.number().int(),
    /** Active incidents that have not ended. */
    openIncidents: z.number().int(),
  }),
  /**
   * Averages per algorithm and mode. Modes are separate because their costs have
   * different units (seconds and metres).
   */
  algorithms: z.array(
    z.object({
      algorithm: z.enum(ALGORITHMS),
      mode: z.enum(ROUTE_MODES),
      runs: z.number().int(),
      found: z.number().int(),
      avgNodesExpanded: z.number(),
      avgRuntimeMs: z.number(),
      /** Over runs that found a route; null if none did. */
      avgCost: z.number().nullable(),
    }),
  ),
});
export type AdminStats = z.infer<typeof adminStatsResponseSchema>;

export const adminIncidentSchema = z.object({
  id: z.number().int(),
  edgeId: z.number().int(),
  type: z.enum(INCIDENT_TYPES),
  bothDirections: z.boolean(),
  roadName: z.string().nullable(),
  reporterEmail: z.string().nullable(),
  startsAt: z.iso.datetime(),
  endsAt: z.iso.datetime(),
  status: z.enum(['open', 'ended', 'resolved']),
});
export type AdminIncident = z.infer<typeof adminIncidentSchema>;
export const adminIncidentListResponseSchema = z.object({
  incidents: z.array(adminIncidentSchema),
});

export const MAX_SCENARIO_MINUTES = 240;
export const DEFAULT_SCENARIO_MINUTES = 30;

export const simulateTrafficSchema = z.strictObject({
  scenario: z.enum(TRAFFIC_SCENARIOS),
  /** How long live traffic stays forced. Ignored for `normal`. */
  durationMinutes: z
    .number()
    .int()
    .min(5)
    .max(MAX_SCENARIO_MINUTES)
    .default(DEFAULT_SCENARIO_MINUTES),
});
export type SimulateTrafficRequest = z.input<typeof simulateTrafficSchema>;

export const trafficScenarioResponseSchema = z.object({
  scenario: z.enum(TRAFFIC_SCENARIOS),
  /** When the forced scenario ends; null for normal traffic. */
  until: z.iso.datetime().nullable(),
  congestedEdges: z.number().int(),
  totalEdges: z.number().int(),
});
export type TrafficScenarioResponse = z.infer<typeof trafficScenarioResponseSchema>;
