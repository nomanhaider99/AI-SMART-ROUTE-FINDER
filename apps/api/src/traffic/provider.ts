import type { LatLng } from '@trf/routing-core';
import type { CongestionLevel, RoadType, TrafficScenario } from '@trf/shared';

export type ForcedScenario = Exclude<TrafficScenario, 'normal'>;

/** What a traffic source needs to know about one directed road. */
export interface TrafficRoad {
  id: number;
  roadType: RoadType;
  midpoint: LatLng;
}

/** Congestion by edge id. Roads that are not listed are free-flowing. */
export type CongestionMap = ReadonlyMap<number, CongestionLevel>;

/**
 * A source of congestion data. The simulator implements it today; a real traffic
 * feed could replace it without changing anything else.
 */
export interface TrafficProvider {
  readonly name: string;
  /** Expected congestion at `time`, which may be now or in the future. */
  /**
   * `scenario` asks a simulation to pretend a situation. A real feed would ignore it.
   */
  getCongestion(
    time: Date,
    roads: readonly TrafficRoad[],
    scenario?: ForcedScenario,
  ): Promise<CongestionMap>;
}
