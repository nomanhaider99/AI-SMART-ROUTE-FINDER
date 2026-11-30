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
import type { GraphStore } from '../graph/graph-store';
import { HttpError } from '../http/errors';
import type { RouteRepository, StoredRun } from '../routing/route-repository';
import { runAlgorithm, snapPoint, type RunOptions } from '../routing/route-service';

export interface RouteDependencies extends RunOptions {
  graphStore: Pick<GraphStore, 'get'>;
  routeRepository: RouteRepository;
}

export function createRouteRouter(deps: RouteDependencies): Router {
  const router = Router();

  /** Runs the algorithms on one graph snapshot, so they see identical data. */
  async function execute(
    request: CompareRequest,
    queryAlgorithm: QueryAlgorithm,
    algorithms: readonly Algorithm[],
  ) {
    const snapshot = await deps.graphStore.get();
    const start = snapPoint(snapshot, request.start, 'start point');
    const end = snapPoint(snapshot, request.end, 'destination');
    const departureTime = request.departureTime ? new Date(request.departureTime) : new Date();
    const context = {
      startNode: start.nodeId,
      endNode: end.nodeId,
      mode: request.mode,
      departureTime,
    };

    const results: RouteResult[] = [];
    const runs: StoredRun[] = [];
    for (const algorithm of algorithms) {
      const { result, run } = runAlgorithm(snapshot, context, algorithm, deps);
      results.push(result);
      runs.push(run);
    }

    const queryId = await deps.routeRepository.save({
      ...context,
      algorithm: queryAlgorithm,
      runs,
    });

    return {
      results,
      response: {
        queryId,
        mode: request.mode,
        departureTime: departureTime.toISOString(),
        trafficApplied: false,
        start,
        end,
      },
    };
  }

  router.post('/', async (req, res) => {
    const { algorithm, ...request } = routeRequestSchema.parse(req.body);
    const { response, results } = await execute(request, algorithm, [algorithm]);
    const [result] = results;
    if (!result) throw new Error('Search produced no result');
    res.json({ ...response, result } satisfies RouteResponse);
  });

  router.post('/compare', async (req, res) => {
    const request = compareRequestSchema.parse(req.body);
    const { response, results } = await execute(request, 'compare', ALGORITHMS);
    res.json({ ...response, results } satisfies CompareResponse);
  });

  router.get('/:id/trace', async (req, res) => {
    const { id } = traceParamsSchema.parse(req.params);
    const requested = traceQuerySchema.parse(req.query).algorithm;

    const available = await deps.routeRepository.listAlgorithms(id);
    if (available.length === 0) {
      throw new HttpError(404, 'QUERY_NOT_FOUND', `No route query with id ${id}`);
    }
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
