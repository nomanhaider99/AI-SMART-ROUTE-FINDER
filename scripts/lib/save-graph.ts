import { edges, incidents, nodes, routeQueries, trafficState, type Database } from '@trf/api/db';
import { count, sql } from 'drizzle-orm';
import type { RoadGraph } from './osm-graph';

// Postgres allows 65535 bind parameters per statement; these stay well below it.
const BATCH_SIZE = 2000;

function* batches<T>(items: readonly T[], size: number): Generator<T[]> {
  for (let start = 0; start < items.length; start += size) {
    yield items.slice(start, start + size);
  }
}

/**
 * Replaces the stored road graph in a single transaction: either the whole new
 * graph is committed or the old one is left untouched.
 *
 * Replacing the graph also deletes rows that point at it (traffic, incidents and
 * query history), so that needs `force` when there is user data to lose.
 */
export async function saveRoadGraph(db: Database, graph: RoadGraph, force: boolean): Promise<void> {
  await db.transaction(async (tx) => {
    const [incidentCount] = await tx.select({ total: count() }).from(incidents);
    const [queryCount] = await tx.select({ total: count() }).from(routeQueries);
    const atRisk = (incidentCount?.total ?? 0) + (queryCount?.total ?? 0);
    if (atRisk > 0 && !force) {
      throw new Error(
        `Re-importing would delete ${incidentCount?.total ?? 0} incident(s) and ` +
          `${queryCount?.total ?? 0} route query record(s). Run again with --force to allow this.`,
      );
    }

    await tx.execute(sql`truncate table ${nodes}, ${edges} restart identity cascade`);
    // Stored live traffic described the old roads; force it to be recomputed.
    await tx.delete(trafficState);

    const idByOsmId = new Map<number, number>();
    for (const batch of batches(graph.nodes, BATCH_SIZE)) {
      const inserted = await tx
        .insert(nodes)
        .values(batch)
        .returning({ id: nodes.id, osmId: nodes.osmId });
      for (const row of inserted) idByOsmId.set(row.osmId, row.id);
    }

    const nodeId = (osmId: number): number => {
      const id = idByOsmId.get(osmId);
      if (id === undefined) throw new Error(`No node stored for OSM id ${osmId}`);
      return id;
    };

    for (const batch of batches(graph.edges, BATCH_SIZE)) {
      await tx.insert(edges).values(
        batch.map(({ fromOsmId, toOsmId, ...edge }) => ({
          ...edge,
          fromNode: nodeId(fromOsmId),
          toNode: nodeId(toOsmId),
        })),
      );
    }
  });

  // Refresh planner statistics after the bulk load.
  await db.execute(sql`analyze ${nodes}, ${edges}`);
}
