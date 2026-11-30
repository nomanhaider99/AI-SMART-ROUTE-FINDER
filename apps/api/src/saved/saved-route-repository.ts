import type { Algorithm, CreateSavedRouteRequest, RouteMode, SavedRoute } from '@trf/shared';
import { and, count, desc, eq } from 'drizzle-orm';
import type { Database } from '../db/client';
import { savedRoutes } from '../db/schema';

export interface SavedRouteRepository {
  /** Newest first. */
  list(userId: number): Promise<SavedRoute[]>;
  count(userId: number): Promise<number>;
  create(userId: number, route: CreateSavedRouteRequest): Promise<SavedRoute>;
  /** False if this user has no such route. */
  remove(userId: number, id: number): Promise<boolean>;
}

interface Row {
  id: number;
  name: string;
  startLat: number;
  startLng: number;
  endLat: number;
  endLng: number;
  preferredAlgorithm: Algorithm;
  mode: RouteMode;
}

const toSavedRoute = (row: Row): SavedRoute => ({
  id: row.id,
  name: row.name,
  start: { lat: row.startLat, lng: row.startLng },
  end: { lat: row.endLat, lng: row.endLng },
  preferredAlgorithm: row.preferredAlgorithm,
  mode: row.mode,
});

export function createSavedRouteRepository(db: Database): SavedRouteRepository {
  return {
    list: async (userId) => {
      const rows = await db
        .select()
        .from(savedRoutes)
        .where(eq(savedRoutes.userId, userId))
        .orderBy(desc(savedRoutes.id));
      return rows.map(toSavedRoute);
    },
    count: async (userId) => {
      const [row] = await db
        .select({ total: count() })
        .from(savedRoutes)
        .where(eq(savedRoutes.userId, userId));
      return row?.total ?? 0;
    },
    create: async (userId, { start, end, ...route }) => {
      const [row] = await db
        .insert(savedRoutes)
        .values({
          ...route,
          userId,
          startLat: start.lat,
          startLng: start.lng,
          endLat: end.lat,
          endLng: end.lng,
        })
        .returning();
      if (!row) throw new Error('Insert into saved_routes returned no row');
      return toSavedRoute(row);
    },
    remove: async (userId, id) => {
      const rows = await db
        .delete(savedRoutes)
        .where(and(eq(savedRoutes.id, id), eq(savedRoutes.userId, userId)))
        .returning({ id: savedRoutes.id });
      return rows.length > 0;
    },
  };
}
