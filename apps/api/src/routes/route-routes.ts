import {
  ALGORITHMS,
  compareRequestSchema,
  routeRequestSchema,
  traceParamsSchema,
  traceQuerySchema,
  type Algorithm,
  type CompareRequest,
  type CompareResponse,
  type QueryAlgorithm,
  type RouteResponse,
  type RouteResult,
  type TraceResponse,
} from '@trf/shared';
import { Router } from 'express';
import { optionalAuth, type AuthDependencies, type AuthUser } from '../auth/middleware';
import type { GraphStore } from '../graph/graph-store';
import { HttpError } from '../http/errors';
import { conditionsAt, type ConditionSources } from '../routing/live-conditions';
import type { RouteRepository, StoredRun } from '../routing/route-repository';
import { runAlgorithm, snapPoint, type RunOptions } from '../routing/route-service';

export interface RouteDependencies extends RunOptions, ConditionSources {
  auth: AuthDependencies;
  graphStore: Pick<GraphStore, 'get'>;
  routeRepository: RouteRepository;
  now?: () => Date;
}

export function createRouteRouter(deps: RouteDependencies): Router {
  const router = Router();
  router.use(optionalAuth(deps.auth));

  /** Runs the algorithms on one graph snapshot, so they see identical data. */
  async function execute(
    request: CompareRequest,
    queryAlgorithm: QueryAlgorithm,
    algorithms: readonly Algorithm[],
    user: AuthUser | undefined,
  ) {
    const snapshot = await deps.graphStore.get();
    const start = snapPoint(snapshot, request.start, 'start point');
    const end = snapPoint(snapshot, request.end, 'destination');
    const departureTime = request.departureTime
      ? new Date(request.departureTime)
      : (deps.now?.() ?? new Date());
    const context = {
      startNode: start.nodeId,
      endNode: end.nodeId,
      mode: request.mode,
      departureTime,
    };

    const { lookup, trafficSource } = await conditionsAt(snapshot, departureTime, deps);

    const results: RouteResult[] = [];
    const runs: StoredRun[] = [];
    for (const algorithm of algorithms) {
      const { result, run } = runAlgorithm(
        snapshot,
        { ...context, conditions: lookup },
        algorithm,
        deps,
      );
      results.push(result);
      runs.push(run);
    }

    const queryId = await deps.routeRepository.save({
      ...context,
      userId: user?.id ?? null,
      algorithm: queryAlgorithm,
      runs,
    });

    return {
      results,
      response: {
        queryId,
        mode: request.mode,
        departureTime: departureTime.toISOString(),
        trafficSource,
        start,
        end,
      },
    };
  }

  router.post('/', async (req, res) => {
    const { algorithm, ...request } = routeRequestSchema.parse(req.body);
    const { response, results } = await execute(request, algorithm, [algorithm], req.user);
    const [result] = results;
    if (!result) throw new Error('Search produced no result');
    res.json({ ...response, result } satisfies RouteResponse);
  });

  router.post('/compare', async (req, res) => {
    const request = compareRequestSchema.parse(req.body);
    const { response, results } = await execute(request, 'compare', ALGORITHMS, req.user);
    res.json({ ...response, results } satisfies CompareResponse);
  });

  router.get('/:id/trace', async (req, res) => {
    const { id } = traceParamsSchema.parse(req.params);
    const requested = traceQuerySchema.parse(req.query).algorithm;

    const query = await deps.routeRepository.findQuery(id);
    // A signed-in user's searches are private to them (and admins). Others get
    // the same answer as for a missing query, so ids reveal nothing.
    const hidden =
      query !== undefined &&
      query.userId !== null &&
      query.userId !== req.user?.id &&
      req.user?.role !== 'admin';
    if (!query || hidden) {
      throw new HttpError(404, 'QUERY_NOT_FOUND', `No route query with id ${id}`);
    }
    const available = query.algorithms;
    const algorithm = requested ?? (available.length === 1 ? available[0] : undefined);
    if (!algorithm) {
      throw new HttpError(
        400,
        'ALGORITHM_REQUIRED',
        `This query ran several algorithms; add ?algorithm= (${available.join(', ')})`,
      );
    }
    const exploredOrder = await deps.routeRepository.getExploredOrder(id, algorithm);
    if (!exploredOrder) {
      throw new HttpError(404, 'RUN_NOT_FOUND', `Query ${id} did not run ${algorithm}`);
    }

    const { graph } = await deps.graphStore.get();
    const coordinates = exploredOrder.map((nodeId): [number, number] => {
      const node = graph.node(nodeId);
      if (!node) {
        throw new HttpError(409, 'STALE_TRACE', 'The road graph changed since this search ran');
      }
      return [node.lat, node.lng];
    });

    res.json({
      queryId: id,
      algorithm,
      nodesExpanded: exploredOrder.length,
      exploredOrder,
      coordinates,
    } satisfies TraceResponse);
  });

  return router;
}
