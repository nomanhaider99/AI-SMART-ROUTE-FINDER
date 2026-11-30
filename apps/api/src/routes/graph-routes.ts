import {
  idParamsSchema,
  nearestNodeQuerySchema,
  nodeActionsQuerySchema,
  type GraphBoundsResponse,
  type NodeActionsResponse,
} from '@trf/shared';
import { Router } from 'express';
import type { GraphStore } from '../graph/graph-store';
import { HttpError } from '../http/errors';
import type { IncidentService } from '../incidents/incident-service';
import { incidentEffects } from '../routing/live-conditions';
import { snapPoint } from '../routing/route-service';

export interface GraphRouteDependencies {
  graphStore: Pick<GraphStore, 'get'>;
  getGraphBounds: () => Promise<GraphBoundsResponse>;
  incidentService: IncidentService;
  now?: () => Date;
}

export function createGraphRouter(deps: GraphRouteDependencies): Router {
  const { graphStore, getGraphBounds, incidentService } = deps;
  const router = Router();

  router.get('/bounds', async (_req, res) => {
    res.json(await getGraphBounds());
  });

  router.get('/nearest', async (req, res) => {
    const point = nearestNodeQuerySchema.parse(req.query);
    res.json(snapPoint(await graphStore.get(), point, 'requested point'));
  });

  router.get('/nodes/:id/actions', async (req, res) => {
    const { id } = idParamsSchema.parse(req.params);
    const { time } = nodeActionsQuerySchema.parse(req.query);
    const at = time ? new Date(time) : (deps.now?.() ?? new Date());

    const snapshot = await graphStore.get();
    const { graph, roads } = snapshot;
    const node = graph.node(id);
    const index = graph.indexOf(id);
    if (!node || index === undefined) {
      throw new HttpError(404, 'NODE_NOT_FOUND', `No road node with id ${id}`);
    }
    const effects = incidentEffects(snapshot, await incidentService.inForceAt(at));
    const actions = graph.arcsFrom(index).map(({ edge }) => {
      const road = roads.get(edge.id);
      if (!road) throw new Error(`Edge ${edge.id} has no road data`);
      return {
        edgeId: edge.id,
        toNodeId: edge.to,
        roadName: road.name,
        roadType: road.roadType,
        lengthM: edge.lengthM,
        closed: effects.get(edge.id)?.closed ?? false,
      };
    });

    res.json({
      node: { id: node.id, lat: node.lat, lng: node.lng },
      actions,
      availableCount: actions.filter((action) => !action.closed).length,
      maxSpeedKmh: graph.maxSpeedKmh,
    } satisfies NodeActionsResponse);
  });

  return router;
}
