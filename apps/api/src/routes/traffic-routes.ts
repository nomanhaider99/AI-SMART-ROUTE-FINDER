import { trafficQuerySchema, type TrafficResponse } from '@trf/shared';
import { Router } from 'express';
import type { GraphStore } from '../graph/graph-store';
import { incidentEffects, type ConditionSources } from '../routing/live-conditions';
import { trafficInView } from '../traffic/traffic-query';

export interface TrafficDependencies extends ConditionSources {
  graphStore: Pick<GraphStore, 'get'>;
  now?: () => Date;
}

export function createTrafficRouter(deps: TrafficDependencies): Router {
  const router = Router();

  router.get('/', async (req, res) => {
    const { bbox, time, limit } = trafficQuerySchema.parse(req.query);
    const at = time ? new Date(time) : (deps.now?.() ?? new Date());
    const snapshot = await deps.graphStore.get();
    const [traffic, incidents] = await Promise.all([
      deps.trafficService.trafficAt(at, snapshot.trafficRoads),
      deps.incidentService.inForceAt(at),
    ]);
    res.json({
      time: at.toISOString(),
      source: traffic.source,
      scenario: traffic.scenario?.name ?? null,
      ...trafficInView(snapshot, bbox, traffic, incidentEffects(snapshot, incidents), limit),
    } satisfies TrafficResponse);
  });

  return router;
}
