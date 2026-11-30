/** A signed-in user's saved routes and query history. */
import {
  createSavedRouteSchema,
  historyQuerySchema,
  idParamsSchema,
  MAX_SAVED_ROUTES,
} from '@trf/shared';
import { Router } from 'express';
import { currentUser, requireAuth, type AuthDependencies } from '../auth/middleware';
import { HttpError } from '../http/errors';
import type { RouteRepository } from '../routing/route-repository';
import type { SavedRouteRepository } from '../saved/saved-route-repository';

export interface UserDataDependencies {
  auth: AuthDependencies;
  savedRoutes: SavedRouteRepository;
  routeRepository: RouteRepository;
}

export function createSavedRouteRouter(deps: UserDataDependencies): Router {
  const router = Router();
  router.use(requireAuth(deps.auth));

  router.get('/', async (req, res) => {
    res.json({ savedRoutes: await deps.savedRoutes.list(currentUser(req).id) });
  });

  router.post('/', async (req, res) => {
    const input = createSavedRouteSchema.parse(req.body);
    const { id: userId } = currentUser(req);
    if ((await deps.savedRoutes.count(userId)) >= MAX_SAVED_ROUTES) {
      throw new HttpError(
        409,
        'SAVED_ROUTE_LIMIT',
        `You can save at most ${MAX_SAVED_ROUTES} routes. Delete one first.`,
      );
    }
    res.status(201).json({ savedRoute: await deps.savedRoutes.create(userId, input) });
  });

  router.delete('/:id', async (req, res) => {
    const { id } = idParamsSchema.parse(req.params);
    // Another user's route looks the same as a missing one.
    if (!(await deps.savedRoutes.remove(currentUser(req).id, id))) {
      throw new HttpError(404, 'SAVED_ROUTE_NOT_FOUND', `No saved route with id ${id}`);
    }
    res.status(204).end();
  });

  return router;
}

export function createHistoryRouter(deps: UserDataDependencies): Router {
  const router = Router();
  router.get('/', requireAuth(deps.auth), async (req, res) => {
    const page = historyQuerySchema.parse(req.query);
    res.json(await deps.routeRepository.history(currentUser(req).id, page));
  });
  return router;
}
