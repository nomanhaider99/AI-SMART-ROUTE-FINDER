import type { Logger } from 'pino';
import type { GraphStore } from '../graph/graph-store';
import type { IncidentService } from '../incidents/incident-service';
import { withSpan } from '../observability/spans';
import type { TrafficService } from './traffic-service';

export interface TrafficJobDependencies {
  graphStore: Pick<GraphStore, 'get'>;
  trafficService: Pick<TrafficService, 'tick'>;
  incidentService: Pick<IncidentService, 'expire'>;
  logger: Logger;
  /** Removes old search animation data; omitted to keep it forever. */
  pruneTraces?: () => Promise<number>;
}

const reason = (error: unknown) => ({
  reason: error instanceof Error ? error.message : error,
});

/**
 * The scheduled work: expire ended incidents (which also reloads the incident
 * cache), then recompute live traffic. It never throws, and one failure does
 * not stop the other step.
 */
export function createTrafficJob(deps: TrafficJobDependencies): () => Promise<void> {
  const run = async () => {
    try {
      const expired = await deps.incidentService.expire();
      if (expired > 0) deps.logger.info(`Expired ${expired} incident(s)`);
    } catch (error) {
      deps.logger.error(reason(error), 'Could not expire incidents');
    }
    try {
      const { trafficRoads } = await deps.graphStore.get();
      const startedAt = performance.now();
      const { congestion } = await deps.trafficService.tick(trafficRoads);
      const milliseconds = Math.round(performance.now() - startedAt);
      deps.logger.info(
        `Traffic updated: ${congestion.size} of ${trafficRoads.length} edges congested (${milliseconds} ms)`,
      );
    } catch (error) {
      deps.logger.error(reason(error), 'Traffic update failed');
    }
    try {
      const pruned = (await deps.pruneTraces?.()) ?? 0;
      if (pruned > 0) deps.logger.info(`Removed ${pruned} old search trace(s)`);
    } catch (error) {
      deps.logger.error(reason(error), 'Could not remove old search traces');
    }
  };
  return () => withSpan('traffic.job', {}, run);
}
