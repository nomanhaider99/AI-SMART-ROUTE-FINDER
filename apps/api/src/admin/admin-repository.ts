import type { AdminStats } from '@trf/shared';
import { and, avg, count, desc, eq, gt, sql } from 'drizzle-orm';
import type { Database } from '../db/client';
import { algorithmRuns, incidents, routeQueries, savedRoutes, users } from '../db/schema';
import type { Incident } from '../incidents/incident-repository';

export type ReportedIncident = Incident & { reporterEmail: string | null };

export interface AdminRepository {
  stats(now: Date): Promise<AdminStats>;
  /** Every incident, newest first, with who reported it. */
  recentIncidents(limit: number): Promise<ReportedIncident[]>;
}

export function createAdminRepository(db: Database): AdminRepository {
  const countOf = async (query: Promise<{ total: number }[]>) => (await query)[0]?.total ?? 0;

  return {
    stats: async (now) => {
      const dayAgo = new Date(now.getTime() - 24 * 60 * 60_000);
      const [queries, queriesLast24h, comparisons, userCount, saved, openIncidents, algorithms] =
        await Promise.all([
          countOf(db.select({ total: count() }).from(routeQueries)),
          countOf(
            db
              .select({ total: count() })
              .from(routeQueries)
              .where(gt(routeQueries.createdAt, dayAgo)),
          ),
          countOf(
            db
              .select({ total: count() })
              .from(routeQueries)
              .where(eq(routeQueries.algorithm, 'compare')),
          ),
          countOf(db.select({ total: count() }).from(users)),
          countOf(db.select({ total: count() }).from(savedRoutes)),
          countOf(
            db
              .select({ total: count() })
              .from(incidents)
              .where(and(eq(incidents.active, true), gt(incidents.endsAt, now))),
          ),
          db
            .select({
              algorithm: algorithmRuns.algorithm,
              mode: routeQueries.mode,
              runs: count(),
              found: sql<number>`count(*) filter (where ${algorithmRuns.found})`.mapWith(Number),
              avgNodesExpanded: avg(algorithmRuns.nodesExpanded).mapWith(Number),
              avgRuntimeMs: avg(algorithmRuns.runtimeMs).mapWith(Number),
              // avg ignores the NULL cost of runs that found no route.
              avgCost: sql<string | null>`avg(${algorithmRuns.pathCost})`,
            })
            .from(algorithmRuns)
            .innerJoin(routeQueries, eq(routeQueries.id, algorithmRuns.queryId))
            .groupBy(algorithmRuns.algorithm, routeQueries.mode)
            .orderBy(routeQueries.mode, algorithmRuns.algorithm),
        ]);

      return {
        totals: {
          queries,
          queriesLast24h,
          comparisons,
          users: userCount,
          savedRoutes: saved,
          openIncidents,
        },
        algorithms: algorithms.map((row) => ({
          ...row,
          avgCost: row.avgCost === null ? null : Number(row.avgCost),
        })),
      };
    },

    recentIncidents: async (limit) => {
      const rows = await db
        .select({ incident: incidents, reporterEmail: users.email })
        .from(incidents)
        .leftJoin(users, eq(users.id, incidents.reportedBy))
        .orderBy(desc(incidents.id))
        .limit(limit);
      return rows.map(({ incident, reporterEmail }) => ({ ...incident, reporterEmail }));
    },
  };
}
