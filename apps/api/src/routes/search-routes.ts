import { searchQuerySchema, type GraphBoundsResponse } from '@trf/shared';
import { Router } from 'express';
import type { GraphStore } from '../graph/graph-store';
import { HttpError } from '../http/errors';
import type { RateLimiters } from '../http/rate-limit';
import type { Geocoder } from '../search/geocoder';
import type { PlaceSearch } from '../search/place-index';
import { searchStreets } from '../search/street-search';

export interface SearchDependencies {
  graphStore: Pick<GraphStore, 'get' | 'peek'>;
  getGraphBounds: () => Promise<GraphBoundsResponse>;
  /** Undefined when outside place search is switched off. */
  geocoder: Geocoder | undefined;
  /** Imported places, searched in memory. Undefined in tests that do not need them. */
  placeSearch?: PlaceSearch | undefined;
}

export function createSearchRouter(deps: SearchDependencies, limits: RateLimiters): Router {
  const router = Router();

  router.get('/streets', async (req, res) => {
    const { q } = searchQuerySchema.parse(req.query);
    res.json({ places: searchStreets(await deps.graphStore.get(), q) });
  });

  /**
   * Suggestions while typing: imported places first, then street names. Streets come from
   * the road graph, so they are left out until it is loaded rather than making the
   * search wait for it.
   */
  router.get('/suggest', async (req, res) => {
    const { q } = searchQuerySchema.parse(req.query);
    const places = deps.placeSearch ? await deps.placeSearch.search(q, 6) : [];
    const snapshot = deps.graphStore.peek();
    const streets = snapshot ? searchStreets(snapshot, q) : [];
    res.json({ places: [...places, ...streets].slice(0, 9) });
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
