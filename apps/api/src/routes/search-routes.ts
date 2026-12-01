import { searchQuerySchema, type GraphBoundsResponse } from '@trf/shared';
import { Router } from 'express';
import type { GraphStore } from '../graph/graph-store';
import { HttpError } from '../http/errors';
import type { RateLimiters } from '../http/rate-limit';
import type { Geocoder } from '../search/geocoder';
import { searchStreets } from '../search/street-search';

export interface SearchDependencies {
  graphStore: Pick<GraphStore, 'get'>;
  getGraphBounds: () => Promise<GraphBoundsResponse>;
  /** Undefined when outside place search is switched off. */
  geocoder: Geocoder | undefined;
}

export function createSearchRouter(deps: SearchDependencies, limits: RateLimiters): Router {
  const router = Router();

  router.get('/streets', async (req, res) => {
    const { q } = searchQuerySchema.parse(req.query);
    res.json({ places: searchStreets(await deps.graphStore.get(), q) });
  });

  router.get('/places', limits.placeSearch, async (req, res) => {
    const { q } = searchQuerySchema.parse(req.query);
    if (!deps.geocoder) {
      throw new HttpError(404, 'SEARCH_DISABLED', 'Place search is switched off');
    }
    const { bounds } = await deps.getGraphBounds();
    res.json({ places: bounds ? await deps.geocoder.search(q, bounds) : [] });
  });

  return router;
}
