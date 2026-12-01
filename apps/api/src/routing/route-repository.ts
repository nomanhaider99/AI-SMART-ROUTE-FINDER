import type { Algorithm, HistoryItem, QueryAlgorithm, RouteMode, StopReason } from '@trf/shared';
import { and, asc, count, desc, eq, inArray, lt, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { Database } from '../db/client';
import { algorithmRuns, nodes, routeQueries } from '../db/schema';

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

export interface HistoryPage {
  limit: number;
  offset: number;
}

export interface RouteRepository {
  /** One user's queries, newest first, with the total number they have. */
  history(userId: number, page: HistoryPage): Promise<{ items: HistoryItem[]; total: number }>;
  /** Stores a query with all its runs, atomically. Returns the query id. */
  save(route: NewRoute): Promise<number>;
  findQuery(queryId: number): Promise<StoredQuery | undefined>;
  getExploredOrder(queryId: number, algorithm: Algorithm): Promise<number[] | undefined>;
  /**
   * Empties the explored orders (by far the largest data) of searches made before
   * a time. History keeps its summaries. Returns how many runs were emptied.
   */
  pruneTraces(before: Date): Promise<number>;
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

    history: async (userId, { limit, offset }) => {
      const startNode = alias(nodes, 'start_node');
      const endNode = alias(nodes, 'end_node');
      const mine = eq(routeQueries.userId, userId);
      const [[counted], queries] = await Promise.all([
        db.select({ total: count() }).from(routeQueries).where(mine),
        db
          .select({
            queryId: routeQueries.id,
            createdAt: routeQueries.createdAt,
            departureTime: routeQueries.departureTime,
            algorithm: routeQueries.algorithm,
            mode: routeQueries.mode,
            startLat: startNode.lat,
            startLng: startNode.lng,
            endLat: endNode.lat,
            endLng: endNode.lng,
          })
          .from(routeQueries)
          .innerJoin(startNode, eq(startNode.id, routeQueries.startNode))
          .innerJoin(endNode, eq(endNode.id, routeQueries.endNode))
          .where(mine)
          .orderBy(desc(routeQueries.createdAt), desc(routeQueries.id))
          .limit(limit)
          .offset(offset),
      ]);
      // Summaries only: the paths and explored orders are large and stay in the database.
      const runs =
        queries.length === 0
          ? []
          : await db
              .select({
                queryId: algorithmRuns.queryId,
                algorithm: algorithmRuns.algorithm,
                found: algorithmRuns.found,
                cost: algorithmRuns.pathCost,
                distanceM: algorithmRuns.distanceM,
                nodesExpanded: algorithmRuns.nodesExpanded,
                runtimeMs: algorithmRuns.runtimeMs,
              })
              .from(algorithmRuns)
              .where(
                inArray(
                  algorithmRuns.queryId,
                  queries.map((query) => query.queryId),
                ),
              )
              .orderBy(asc(algorithmRuns.id));

      return {
        total: counted?.total ?? 0,
        items: queries.map(({ startLat, startLng, endLat, endLng, ...query }) => ({
          ...query,
          createdAt: query.createdAt.toISOString(),
          departureTime: query.departureTime.toISOString(),
          start: { lat: startLat, lng: startLng },
          end: { lat: endLat, lng: endLng },
          runs: runs
            .filter((run) => run.queryId === query.queryId)
            .map(({ queryId: _queryId, ...run }) => run),
        })),
      };
    },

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

    pruneTraces: async (before) => {
      const pruned = await db
        .update(algorithmRuns)
        .set({ exploredOrder: [] })
        .where(
          and(
            sql`${algorithmRuns.exploredOrder} <> '[]'::jsonb`,
            inArray(
              algorithmRuns.queryId,
              db
                .select({ id: routeQueries.id })
                .from(routeQueries)
                .where(lt(routeQueries.createdAt, before)),
            ),
          ),
        )
        .returning({ id: algorithmRuns.id });
      return pruned.length;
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
