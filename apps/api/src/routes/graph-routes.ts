import { nearestNodeQuerySchema, type GraphBoundsResponse } from '@trf/shared';
import { Router } from 'express';
import type { GraphStore } from '../graph/graph-store';
import { snapPoint } from '../routing/route-service';

export interface GraphRouteDependencies {
  graphStore: Pick<GraphStore, 'get'>;
  getGraphBounds: () => Promise<GraphBoundsResponse>;
}

export function createGraphRouter({ graphStore, getGraphBounds }: GraphRouteDependencies): Router {
  const router = Router();

  router.get('/bounds', async (_req, res) => {
    res.json(await getGraphBounds());
  });

  router.get('/nearest', async (req, res) => {
    const point = nearestNodeQuerySchema.parse(req.query);
    res.json(snapPoint(await graphStore.get(), point, 'requested point'));
  });

  return router;
}
