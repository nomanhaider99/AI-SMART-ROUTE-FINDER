/**
 * The "live graph": the cached road graph plus the conditions that apply at one
 * departure time. Conditions are layered over the graph instead of editing it,
 * because both traffic and incidents depend on when the trip starts. A closed
 * edge is excluded from the search, so it is not an available action.
 */
import {
  CONGESTION_MULTIPLIERS,
  type ConditionLookup,
  type EdgeCondition,
} from '@trf/routing-core';
import type { CongestionLevel, IncidentType } from '@trf/shared';
import { twinOf, type GraphSnapshot } from '../graph/graph-store';
import type { Incident } from '../incidents/incident-repository';
import type { IncidentService } from '../incidents/incident-service';
import type { TrafficService, TrafficView } from '../traffic/traffic-service';

/** Slowdown for incidents that do not close the road. */
export const INCIDENT_MULTIPLIERS: Readonly<Record<Exclude<IncidentType, 'closure'>, number>> = {
  accident: 2,
  roadwork: 1.5,
};

export interface IncidentEffect {
  closed: boolean;
  multiplier: number;
}

/**
 * The effect of incidents on each edge. A closure overrides everything. Several
 * slowdowns on one road do not stack; the largest applies.
 */
export function incidentEffects(
  snapshot: GraphSnapshot,
  incidents: readonly Incident[],
): Map<number, IncidentEffect> {
  const effects = new Map<number, IncidentEffect>();
  for (const incident of incidents) {
    const edgeIds = [incident.edgeId];
    if (incident.bothDirections) {
      const twin = twinOf(snapshot, incident.edgeId);
      if (twin !== undefined) edgeIds.push(twin);
    }
    for (const edgeId of edgeIds) {
      const previous = effects.get(edgeId) ?? { closed: false, multiplier: 1 };
      effects.set(
        edgeId,
        incident.type === 'closure'
          ? { ...previous, closed: true }
          : {
              ...previous,
              multiplier: Math.max(previous.multiplier, INCIDENT_MULTIPLIERS[incident.type]),
            },
      );
    }
  }
  return effects;
}

// Shared objects, so that looking up a condition during a search allocates nothing.
const BY_LEVEL = Object.fromEntries(
  Object.entries(CONGESTION_MULTIPLIERS).map(([level, multiplier]) => [
    level,
    { congestionMultiplier: multiplier },
  ]),
) as Record<CongestionLevel, EdgeCondition>;

export function conditionLookup(
  traffic: TrafficView,
  effects: ReadonlyMap<number, IncidentEffect>,
): ConditionLookup {
  const overrides = new Map<number, EdgeCondition>();
  for (const [edgeId, effect] of effects) {
    overrides.set(edgeId, {
      closed: effect.closed,
      congestionMultiplier: CONGESTION_MULTIPLIERS[traffic.congestion.get(edgeId) ?? 'free'],
      incidentMultiplier: effect.multiplier,
    });
  }
  return (edge) => {
    const override = overrides.get(edge.id);
    if (override) return override;
    const level = traffic.congestion.get(edge.id);
    return level && BY_LEVEL[level];
  };
}

export interface LiveConditions {
  trafficSource: TrafficView['source'];
  lookup: ConditionLookup;
  /** What the lookup was built from, for recognising identical conditions. */
  fingerprint: { congestion: object; incidents: string };
}

export interface ConditionSources {
  trafficService: TrafficService;
  incidentService: IncidentService;
}

/** One fixed set of conditions for a departure time, shared by every algorithm. */
export async function conditionsAt(
  snapshot: GraphSnapshot,
  departure: Date,
  { trafficService, incidentService }: ConditionSources,
): Promise<LiveConditions> {
  const [traffic, incidents] = await Promise.all([
    trafficService.trafficAt(departure, snapshot.trafficRoads),
    incidentService.inForceAt(departure),
  ]);
  return {
    trafficSource: traffic.source,
    lookup: conditionLookup(traffic, incidentEffects(snapshot, incidents)),
    fingerprint: {
      congestion: traffic.congestion,
      incidents: incidents
        .map((i) => `${i.id}:${i.type}:${i.edgeId}:${i.bothDirections}`)
        .sort()
        .join(','),
    },
  };
}
