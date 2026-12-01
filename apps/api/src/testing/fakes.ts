/** In-memory stand-ins for the database repositories. */
import type { Algorithm, SavedRoute } from '@trf/shared';
import type { AdminRepository } from '../admin/admin-repository';
import type { User, UserRepository } from '../auth/user-repository';
import type { Incident, IncidentRepository } from '../incidents/incident-repository';
import type { NewRoute, RouteRepository, StoredRun } from '../routing/route-repository';
import type { SavedRouteRepository } from '../saved/saved-route-repository';
import type { LiveTraffic, LiveTrafficStore } from '../traffic/traffic-service';

export interface MemoryRouteRepository extends RouteRepository {
  saved: NewRoute[];
}

export function memoryRouteRepository(): MemoryRouteRepository {
  const saved: NewRoute[] = [];
  const runsOf = (queryId: number): StoredRun[] => saved[queryId - 1]?.runs ?? [];
  return {
    saved,
    // Copied, as a database would, so later changes cannot reach the caller's objects.
    save: (route) =>
      Promise.resolve(saved.push({ ...route, runs: route.runs.map((run) => ({ ...run })) })),
    history: (userId, { limit, offset }) => {
      const mine = saved
        .map((query, index) => ({ query, queryId: index + 1 }))
        .filter(({ query }) => query.userId === userId)
        .reverse();
      return Promise.resolve({
        total: mine.length,
        items: mine.slice(offset, offset + limit).map(({ query, queryId }) => ({
          queryId,
          createdAt: query.departureTime.toISOString(),
          departureTime: query.departureTime.toISOString(),
          algorithm: query.algorithm,
          mode: query.mode,
          start: { lat: 0, lng: 0 },
          end: { lat: 0, lng: 0 },
          runs: query.runs.map((run) => ({
            algorithm: run.algorithm,
            found: run.found,
            cost: run.pathCost,
            distanceM: run.distanceM,
            nodesExpanded: run.nodesExpanded,
            runtimeMs: run.runtimeMs,
          })),
        })),
      });
    },
    findQuery: (queryId) => {
      const query = saved[queryId - 1];
      return Promise.resolve(
        query && { userId: query.userId, algorithms: query.runs.map((run) => run.algorithm) },
      );
    },
    pruneTraces: (before) => {
      let pruned = 0;
      for (const query of saved) {
        if (query.departureTime >= before) continue;
        for (const run of query.runs) {
          if (run.exploredOrder.length === 0) continue;
          run.exploredOrder = [];
          pruned++;
        }
      }
      return Promise.resolve(pruned);
    },
    getExploredOrder: (queryId: number, algorithm: Algorithm) =>
      Promise.resolve(runsOf(queryId).find((run) => run.algorithm === algorithm)?.exploredOrder),
  };
}

export interface MemoryUserRepository extends UserRepository {
  rows: User[];
}

export function memoryUserRepository(): MemoryUserRepository {
  const rows: User[] = [];
  return {
    rows,
    findById: (id) => Promise.resolve(rows.find((user) => user.id === id)),
    findByEmail: (email) => Promise.resolve(rows.find((user) => user.email === email)),
    create: (email, passwordHash) => {
      if (rows.some((user) => user.email === email)) return Promise.resolve(undefined);
      const user: User = {
        id: rows.length + 1,
        email,
        passwordHash,
        role: 'user',
        createdAt: new Date(),
      };
      rows.push(user);
      return Promise.resolve(user);
    },
  };
}

export interface MemoryIncidentRepository extends IncidentRepository {
  rows: Incident[];
}

export function memoryIncidentRepository(): MemoryIncidentRepository {
  const rows: Incident[] = [];
  const copy = (incident: Incident): Incident => ({ ...incident });
  return {
    rows,
    listCurrent: (now) =>
      Promise.resolve(rows.filter((row) => row.active && row.endsAt > now).map(copy)),
    findById: (id) => {
      const row = rows.find((candidate) => candidate.id === id);
      return Promise.resolve(row && copy(row));
    },
    create: (incident) => {
      const row = { ...incident, id: rows.length + 1, active: true };
      rows.push(row);
      return Promise.resolve(copy(row));
    },
    deactivate: (id) => {
      const row = rows.find((candidate) => candidate.id === id);
      if (row) row.active = false;
      return Promise.resolve();
    },
    deactivateExpired: (now) => {
      const expired = rows.filter((row) => row.active && row.endsAt <= now);
      for (const row of expired) row.active = false;
      return Promise.resolve(expired.length);
    },
  };
}

export interface MemoryTrafficStore extends LiveTrafficStore {
  stored: (LiveTraffic & { provider: string }) | undefined;
}

export function memoryTrafficStore(): MemoryTrafficStore {
  const store: MemoryTrafficStore = {
    stored: undefined,
    load: (provider) =>
      Promise.resolve(store.stored?.provider === provider ? store.stored : undefined),
    save: (provider, live) => {
      store.stored = { provider, ...live };
      return Promise.resolve();
    },
  };
  return store;
}

export interface MemorySavedRouteRepository extends SavedRouteRepository {
  rows: (SavedRoute & { userId: number })[];
}

export function memorySavedRouteRepository(): MemorySavedRouteRepository {
  const rows: MemorySavedRouteRepository['rows'] = [];
  let nextId = 1;
  return {
    rows,
    list: (userId) =>
      Promise.resolve(
        rows
          .filter((row) => row.userId === userId)
          .map(({ userId: _owner, ...route }) => route)
          .reverse(),
      ),
    count: (userId) => Promise.resolve(rows.filter((row) => row.userId === userId).length),
    create: (userId, route) => {
      const saved = { ...route, id: nextId++ };
      rows.push({ ...saved, userId });
      return Promise.resolve(saved);
    },
    remove: (userId, id) => {
      const index = rows.findIndex((row) => row.id === id && row.userId === userId);
      if (index >= 0) rows.splice(index, 1);
      return Promise.resolve(index >= 0);
    },
  };
}

/** Statistics are computed by SQL (tested against Postgres); this fake is minimal. */
export function memoryAdminRepository(
  users: MemoryUserRepository,
  incidents: MemoryIncidentRepository,
): AdminRepository {
  return {
    stats: () =>
      Promise.resolve({
        totals: {
          queries: 0,
          queriesLast24h: 0,
          comparisons: 0,
          users: users.rows.length,
          savedRoutes: 0,
          openIncidents: incidents.rows.filter((row) => row.active).length,
        },
        algorithms: [],
      }),
    recentIncidents: (limit) =>
      Promise.resolve(
        incidents.rows
          .toReversed()
          .slice(0, limit)
          .map((row) => ({
            ...row,
            reporterEmail: users.rows.find((user) => user.id === row.reportedBy)?.email ?? null,
          })),
      ),
  };
}
