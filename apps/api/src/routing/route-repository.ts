import type { Algorithm, QueryAlgorithm, RouteMode, StopReason } from '@trf/shared';
import { and, asc, eq } from 'drizzle-orm';
import type { Database } from '../db/client';
import { algorithmRuns, routeQueries } from '../db/schema';

export interface StoredRun {
  algorithm: Algorithm;
  found: boolean;
  stopReason: StopReason;
  pathCost: number | null;
  distanceM: number | null;
  nodesExpanded: number;
  maxFrontier: number;
  runtimeMs: number;
  path: number[];
  pathEdgeIds: number[];
  exploredOrder: number[];
}

export interface NewRoute {
  /** Null for anonymous queries. */
  userId: number | null;
  startNode: number;
  endNode: number;
  algorithm: QueryAlgorithm;
  mode: RouteMode;
  departureTime: Date;
  runs: StoredRun[];
}

export interface StoredQuery {
  userId: number | null;
  /** Algorithms that ran, in order. */
  algorithms: Algorithm[];
}

export interface RouteRepository {
  /** Stores a query with all its runs, atomically. Returns the query id. */
  save(route: NewRoute): Promise<number>;
  findQuery(queryId: number): Promise<StoredQuery | undefined>;
  getExploredOrder(queryId: number, algorithm: Algorithm): Promise<number[] | undefined>;
}

export function createRouteRepository(db: Database): RouteRepository {
  return {
    save: ({ runs, ...query }) =>
      db.transaction(async (tx) => {
        const [inserted] = await tx
          .insert(routeQueries)
          .values(query)
          .returning({ id: routeQueries.id });
        if (!inserted) throw new Error('Insert into route_queries returned no row');
        await tx
          .insert(algorithmRuns)
          .values(runs.map((run) => ({ ...run, queryId: inserted.id })));
        return inserted.id;
      }),

    findQuery: async (queryId) => {
      const rows = await db
        .select({ userId: routeQueries.userId, algorithm: algorithmRuns.algorithm })
        .from(routeQueries)
        .innerJoin(algorithmRuns, eq(algorithmRuns.queryId, routeQueries.id))
        .where(eq(routeQueries.id, queryId))
        .orderBy(asc(algorithmRuns.id));
      const [first] = rows;
      return first && { userId: first.userId, algorithms: rows.map((row) => row.algorithm) };
    },

    getExploredOrder: async (queryId, algorithm) => {
      const [row] = await db
        .select({ exploredOrder: algorithmRuns.exploredOrder })
        .from(algorithmRuns)
        .where(and(eq(algorithmRuns.queryId, queryId), eq(algorithmRuns.algorithm, algorithm)));
      return row?.exploredOrder;
    },
  };
}
