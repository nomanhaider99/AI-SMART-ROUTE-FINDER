/**
 * The path cost of PLAN.md sections 1A and 4:
 *
 *   free_flow_time = length_m / (speed_limit_kmh / 3.6)
 *   travel_time    = free_flow_time * congestion_multiplier * incident_multiplier
 *   cost           = travel_time ("fastest") or length_m ("shortest")
 *   closed edge    = Infinity (excluded from the graph)
 */
import type { GraphEdge } from './graph';

export type RouteMode = 'fastest' | 'shortest';

/** Current conditions on one edge. Everything omitted means "normal". */
export interface EdgeCondition {
  readonly closed?: boolean;
  readonly congestionMultiplier?: number;
  readonly incidentMultiplier?: number;
}

export type ConditionLookup = (edge: GraphEdge) => EdgeCondition | undefined;

/** A multiplier below 1.0 would let travel beat the heuristic's best case. */
function checkedMultiplier(value: number, edge: GraphEdge): number {
  if (!Number.isFinite(value) || value < 1) {
    throw new RangeError(`Edge ${edge.id}: multipliers must be at least 1.0, got ${value}`);
  }
  return value;
}

export const kmhToMs = (kmh: number): number => kmh / 3.6;

export const freeFlowTimeS = (edge: GraphEdge): number =>
  edge.lengthM / kmhToMs(edge.speedLimitKmh);

export function travelTimeS(edge: GraphEdge, condition?: EdgeCondition): number {
  return (
    freeFlowTimeS(edge) *
    checkedMultiplier(condition?.congestionMultiplier ?? 1, edge) *
    checkedMultiplier(condition?.incidentMultiplier ?? 1, edge)
  );
}

/** Seconds in "fastest" mode, metres in "shortest" mode; Infinity if closed. */
export function edgeCost(edge: GraphEdge, mode: RouteMode, condition?: EdgeCondition): number {
  if (condition?.closed) return Number.POSITIVE_INFINITY;
  return mode === 'shortest' ? edge.lengthM : travelTimeS(edge, condition);
}
