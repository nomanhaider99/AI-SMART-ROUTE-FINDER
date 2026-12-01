/**
 * Runs the real SQL against Postgres: `npm run test:integration` (needs the
 * database from docker compose). It uses a separate database, by default
 * `traffic_test`, which is wiped on every run.
 */
import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { saveRoadGraph } from '../../../../scripts/lib/save-graph';
import type { RoadGraph } from '../../../../scripts/lib/osm-graph';
import { buildTrafficProfiles } from '../../../../scripts/lib/traffic-profiles';
import { InMemorySpanExporter, SimpleSpanProcessor } from '@opentelemetry/sdk-trace';
import { createAdminRepository } from '../admin/admin-repository';
import { createUserRepository } from '../auth/user-repository';
import { instrumentPool } from '../observability/db-tracing';
import { withSpan } from '../observability/spans';
import { registerTracing } from '../observability/tracing';
import { databaseEnvSchema, loadEnv } from '../config/load-env';
import { loadGraphData } from '../graph/graph-repository';
import { createIncidentRepository } from '../incidents/incident-repository';
import { createRouteRepository } from '../routing/route-repository';
import { createSavedRouteRepository } from '../saved/saved-route-repository';
import { createLiveTrafficStore, loadTrafficProfiles } from '../traffic/traffic-repository';
import { createDatabase, type DatabaseHandle } from './client';
import { edgeTraffic, trafficProfiles } from './schema';

const TEST_DATABASE = 'traffic_test';

const baseUrl = loadEnv(databaseEnvSchema).DATABASE_URL;
const testUrl = new URL(baseUrl);
testUrl.pathname = `/${TEST_DATABASE}`;

let handle: DatabaseHandle;

/** A triangle of two-way and one-way roads. */
const graph: RoadGraph = {
  nodes: [1, 2, 3].map((osmId) => ({ osmId, lat: 24.85, lng: 67 + osmId / 100 })),
  edges: (
    [
      [1, 2],
      [2, 1],
      [2, 3],
    ] as const
  ).map(([from, to]) => ({
    fromOsmId: from,
    toOsmId: to,
    lengthM: 1100,
    roadType: 'primary',
    speedLimitKmh: 60,
    name: 'Test Road',
    oneWay: from === 2 && to === 3,
    geometry: [
      [24.85, 67 + from / 100],
      [24.85, 67 + to / 100],
    ],
  })),
  stats: {
    drivableWays: 2,
    segments: 2,
    segmentsOutsideLargestComponent: 0,
    shapePointsMerged: 0,
    loopsDropped: 0,
  },
};

beforeAll(async () => {
  const admin = createDatabase(baseUrl);
  const existing = await admin.pool.query('select 1 from pg_database where datname = $1', [
    TEST_DATABASE,
  ]);
  if (existing.rowCount === 0) await admin.pool.query(`create database ${TEST_DATABASE}`);
  await admin.close();

  handle = createDatabase(testUrl.toString());
  // Safety net before dropping anything.
  const current = await handle.pool.query<{ name: string }>('select current_database() as name');
  if (current.rows[0]?.name !== TEST_DATABASE) throw new Error('Not the test database');
  await handle.db.execute(sql`drop schema if exists public cascade`);
  await handle.db.execute(sql`drop schema if exists drizzle cascade`);
  await handle.db.execute(sql`create schema public`);
  await migrate(handle.db, {
    migrationsFolder: fileURLToPath(new URL('../../drizzle', import.meta.url)),
  });
});

afterAll(async () => {
  await handle.close();
});

beforeEach(async () => {
  await handle.db.execute(sql`
    truncate users, nodes, edges, traffic_profiles, edge_traffic, traffic_state,
      incidents, route_queries, algorithm_runs, saved_routes restart identity cascade`);
  await saveRoadGraph(handle.db, graph, true);
});

const user = async (email = 'a@example.com') => {
  const created = await createUserRepository(handle.db).create(email, 'hash');
  if (!created) throw new Error('user not created');
  return created;
};

describe('users', () => {
  it('creates normal users and refuses a duplicate email', async () => {
    const repository = createUserRepository(handle.db);
    const created = await user();
    expect(created.role).toBe('user');
    await expect(repository.create('a@example.com', 'other')).resolves.toBeUndefined();
    await expect(repository.findByEmail('a@example.com')).resolves.toEqual(created);
    await expect(repository.findById(created.id)).resolves.toEqual(created);
    await expect(repository.findById(999)).resolves.toBeUndefined();
  });
});

describe('road graph and profiles', () => {
  it('loads the graph with the attributes routing needs', async () => {
    const data = await loadGraphData(handle.db);
    expect(data.nodes).toHaveLength(3);
    expect(data.edges).toHaveLength(3);
    expect(data.edges.find((edge) => edge.oneWay)).toMatchObject({
      roadType: 'primary',
      name: 'Test Road',
      speedLimitKmh: 60,
      lengthM: 1100,
    });
  });

  it('groups profiles into 24 hours per road type', async () => {
    await handle.db.insert(trafficProfiles).values(buildTrafficProfiles());
    const profiles = await loadTrafficProfiles(handle.db);
    expect(profiles.get('primary')).toHaveLength(24);
    expect(profiles.get('primary')?.[8]).toBe(2.6);
  });
});

describe('live traffic store', () => {
  const first = new Date('2026-12-01T03:00:00Z');
  const second = new Date('2026-12-01T03:05:00Z');
  const rows = () => handle.db.select().from(edgeTraffic).orderBy(edgeTraffic.edgeId);

  it('is empty before the first save', async () => {
    await expect(createLiveTrafficStore(handle.db).load('sim')).resolves.toBeUndefined();
  });

  it('stores only congested roads and rewrites only rows that changed', async () => {
    const store = createLiveTrafficStore(handle.db);
    await store.save('sim', {
      updatedAt: first,
      congestion: new Map([
        [1, 'heavy'],
        [2, 'light'],
      ]),
    });
    await store.save('sim', {
      updatedAt: second,
      congestion: new Map([
        [1, 'heavy'],
        [3, 'standstill'],
      ]),
    });
    expect(await rows()).toEqual([
      { edgeId: 1, level: 'heavy', multiplier: 2.6, updatedAt: first },
      { edgeId: 3, level: 'standstill', multiplier: 4, updatedAt: second },
    ]);
    const loaded = await store.load('sim');
    expect(loaded?.updatedAt).toEqual(second);
    expect([...(loaded?.congestion ?? [])].sort()).toEqual([
      [1, 'heavy'],
      [3, 'standstill'],
    ]);
    await expect(store.load('another-provider')).resolves.toBeUndefined();
  });

  it('can return to completely free roads', async () => {
    const store = createLiveTrafficStore(handle.db);
    await store.save('sim', { updatedAt: first, congestion: new Map([[1, 'heavy']]) });
    await store.save('sim', { updatedAt: second, congestion: new Map() });
    expect(await rows()).toEqual([]);
    expect((await store.load('sim'))?.updatedAt).toEqual(second);
  });

  it('handles more roads than a statement has bind parameters, ignoring unknown ids', async () => {
    const store = createLiveTrafficStore(handle.db);
    const congestion = new Map(
      Array.from({ length: 100_000 }, (_, i) => [i + 1, 'moderate' as const]),
    );
    await store.save('sim', { updatedAt: first, congestion });
    expect(await rows()).toHaveLength(3);
  });

  it('is discarded by a road re-import', async () => {
    const store = createLiveTrafficStore(handle.db);
    await store.save('sim', { updatedAt: first, congestion: new Map([[1, 'heavy']]) });
    await saveRoadGraph(handle.db, graph, false);
    await expect(store.load('sim')).resolves.toBeUndefined();
  });
});

describe('incidents', () => {
  const now = new Date('2026-12-01T12:00:00Z');
  const hours = (count: number) => new Date(now.getTime() + count * 3_600_000);

  it('lists current ones, resolves and expires', async () => {
    const repository = createIncidentRepository(handle.db);
    const { id: reportedBy } = await user();
    const create = (startsAt: Date, endsAt: Date) =>
      repository.create({
        edgeId: 1,
        type: 'closure',
        bothDirections: true,
        reportedBy,
        startsAt,
        endsAt,
      });
    const ended = await create(hours(-3), hours(-1));
    const running = await create(hours(-1), hours(1));
    const scheduled = await create(hours(2), hours(3));

    const ids = async () => (await repository.listCurrent(now)).map((incident) => incident.id);
    await expect(ids()).resolves.toEqual([running.id, scheduled.id]);
    await expect(repository.deactivateExpired(now)).resolves.toBe(1);
    await expect(repository.deactivateExpired(now)).resolves.toBe(0);
    await expect(repository.findById(ended.id)).resolves.toMatchObject({ active: false });
    await repository.deactivate(running.id);
    await expect(ids()).resolves.toEqual([scheduled.id]);
    await expect(repository.findById(999)).resolves.toBeUndefined();
  });

  it('makes a re-import ask for --force', async () => {
    await createIncidentRepository(handle.db).create({
      edgeId: 1,
      type: 'accident',
      bothDirections: false,
      reportedBy: null,
      startsAt: now,
      endsAt: hours(1),
    });
    await expect(saveRoadGraph(handle.db, graph, false)).rejects.toThrow(/--force/);
  });
});

describe('route history', () => {
  it('saves a query with its runs and owner, atomically', async () => {
    const repository = createRouteRepository(handle.db);
    const { id: userId } = await user();
    const [start, , end] = (await loadGraphData(handle.db)).nodes;
    if (!start || !end) throw new Error('missing nodes');
    const run = {
      algorithm: 'astar',
      found: true,
      stopReason: 'goal',
      pathCost: 12.5,
      distanceM: 100,
      nodesExpanded: 2,
      maxFrontier: 1,
      runtimeMs: 0.5,
      path: [start.id, end.id],
      pathEdgeIds: [1],
      exploredOrder: [start.id, end.id],
    } as const;
    const query = {
      userId,
      startNode: start.id,
      endNode: end.id,
      algorithm: 'compare',
      mode: 'fastest',
      departureTime: new Date(),
    } as const;
    const copy = { ...run, path: [...run.path], pathEdgeIds: [...run.pathEdgeIds] };
    const first = { ...copy, exploredOrder: [...run.exploredOrder] };

    const id = await repository.save({
      ...query,
      runs: [first, { ...first, algorithm: 'ucs' }],
    });
    await expect(repository.findQuery(id)).resolves.toEqual({
      userId,
      algorithms: ['astar', 'ucs'],
    });
    await expect(repository.getExploredOrder(id, 'ucs')).resolves.toEqual(first.exploredOrder);
    await expect(repository.getExploredOrder(id, 'bfs')).resolves.toBeUndefined();
    await expect(repository.findQuery(999)).resolves.toBeUndefined();

    // A duplicate run breaks a constraint, so the query row is rolled back too.
    await expect(repository.save({ ...query, runs: [first, first] })).rejects.toThrow();
    const count = await handle.pool.query('select count(*)::int as n from route_queries');
    expect(count.rows[0]).toEqual({ n: 1 });
  });
});

describe('saved routes', () => {
  it('creates, lists newest first, counts, and only lets the owner delete', async () => {
    const repository = createSavedRouteRepository(handle.db);
    const { id: owner } = await user();
    const { id: other } = await user('b@example.com');
    const route = {
      name: 'Commute',
      start: { lat: 24.81, lng: 67.03 },
      end: { lat: 24.92, lng: 67.1 },
      preferredAlgorithm: 'astar',
      mode: 'shortest',
    } as const;
    const first = await repository.create(owner, route);
    const second = await repository.create(owner, { ...route, name: 'Return' });
    expect(first).toEqual({ ...route, id: first.id });
    await expect(repository.list(owner)).resolves.toEqual([second, first]);
    await expect(repository.count(owner)).resolves.toBe(2);
    await expect(repository.list(other)).resolves.toEqual([]);
    await expect(repository.remove(other, first.id)).resolves.toBe(false);
    await expect(repository.remove(owner, first.id)).resolves.toBe(true);
    await expect(repository.count(owner)).resolves.toBe(1);
  });
});

describe('history query', () => {
  it('returns the user’s queries with coordinates and run summaries, in pages', async () => {
    const repository = createRouteRepository(handle.db);
    const { id: userId } = await user();
    const [start, , end] = (await loadGraphData(handle.db)).nodes;
    if (!start || !end) throw new Error('missing nodes');
    const save = (owner: number | null, mode: 'fastest' | 'shortest') =>
      repository.save({
        userId: owner,
        startNode: start.id,
        endNode: end.id,
        algorithm: 'bfs',
        mode,
        departureTime: new Date('2026-12-02T03:00:00Z'),
        runs: [
          {
            algorithm: 'bfs',
            found: false,
            stopReason: 'unreachable',
            pathCost: null,
            distanceM: null,
            nodesExpanded: 1,
            maxFrontier: 1,
            runtimeMs: 0.1,
            path: [],
            pathEdgeIds: [],
            exploredOrder: [start.id],
          },
        ],
      });
    const older = await save(userId, 'fastest');
    await save(null, 'fastest');
    const newer = await save(userId, 'shortest');

    const page = await repository.history(userId, { limit: 1, offset: 0 });
    expect(page.total).toBe(2);
    expect(page.items).toEqual([
      expect.objectContaining({
        queryId: newer,
        mode: 'shortest',
        departureTime: '2026-12-02T03:00:00.000Z',
        start: { lat: start.lat, lng: start.lng },
        end: { lat: end.lat, lng: end.lng },
        runs: [
          {
            algorithm: 'bfs',
            found: false,
            cost: null,
            distanceM: null,
            nodesExpanded: 1,
            runtimeMs: 0.1,
          },
        ],
      }),
    ]);
    const second = await repository.history(userId, { limit: 5, offset: 1 });
    expect(second.items.map((item) => item.queryId)).toEqual([older]);
    await expect(repository.history(999, { limit: 5, offset: 0 })).resolves.toEqual({
      items: [],
      total: 0,
    });
  });
});

describe('admin statistics, trace pruning and scenarios', () => {
  async function seedRuns() {
    const routes = createRouteRepository(handle.db);
    const { id: userId } = await user();
    const [start, , end] = (await loadGraphData(handle.db)).nodes;
    if (!start || !end) throw new Error('missing nodes');
    const run = (found: boolean, cost: number | null, nodes: number) => ({
      algorithm: 'astar' as const,
      found,
      stopReason: found ? ('goal' as const) : ('unreachable' as const),
      pathCost: cost,
      distanceM: cost,
      nodesExpanded: nodes,
      maxFrontier: 1,
      runtimeMs: nodes / 10,
      path: [start.id],
      pathEdgeIds: [],
      exploredOrder: [start.id, end.id],
    });
    for (const [mode, one] of [
      ['fastest', run(true, 10, 100)],
      ['fastest', run(true, 20, 300)],
      ['fastest', run(false, null, 200)],
      ['shortest', run(true, 5000, 50)],
    ] as const) {
      await routes.save({
        userId,
        startNode: start.id,
        endNode: end.id,
        algorithm: 'astar',
        mode,
        departureTime: new Date(),
        runs: [one],
      });
    }
    return { routes, userId };
  }

  it('averages per algorithm and mode, ignoring missing costs', async () => {
    await seedRuns();
    const stats = await createAdminRepository(handle.db).stats(new Date());
    expect(stats.totals).toMatchObject({ queries: 4, queriesLast24h: 4, users: 1 });
    expect(stats.algorithms).toEqual([
      {
        algorithm: 'astar',
        mode: 'fastest',
        runs: 3,
        found: 2,
        avgNodesExpanded: 200,
        avgRuntimeMs: 20,
        avgCost: 15,
      },
      {
        algorithm: 'astar',
        mode: 'shortest',
        runs: 1,
        found: 1,
        avgNodesExpanded: 50,
        avgRuntimeMs: 5,
        avgCost: 5000,
      },
    ]);
  });

  it('works with no data at all', async () => {
    const stats = await createAdminRepository(handle.db).stats(new Date());
    expect(stats.algorithms).toEqual([]);
    expect(stats.totals.queries).toBe(0);
  });

  it('lists incidents with their reporter', async () => {
    const { id: reportedBy } = await user('reporter@example.com');
    await createIncidentRepository(handle.db).create({
      edgeId: 1,
      type: 'closure',
      bothDirections: true,
      reportedBy,
      startsAt: new Date(),
      endsAt: new Date(Date.now() + 60_000),
    });
    const [row] = await createAdminRepository(handle.db).recentIncidents(10);
    expect(row).toMatchObject({ edgeId: 1, reporterEmail: 'reporter@example.com' });
  });

  it('empties old traces once, keeping the history summaries', async () => {
    const { routes, userId } = await seedRuns();
    await expect(routes.pruneTraces(new Date(Date.now() - 60_000))).resolves.toBe(0);
    await expect(routes.pruneTraces(new Date(Date.now() + 60_000))).resolves.toBe(4);
    await expect(routes.pruneTraces(new Date(Date.now() + 60_000))).resolves.toBe(0);
    await expect(routes.getExploredOrder(1, 'astar')).resolves.toEqual([]);
    expect((await routes.history(userId, { limit: 10, offset: 0 })).total).toBe(4);
  });

  it('stores and reloads a forced scenario', async () => {
    const store = createLiveTrafficStore(handle.db);
    const scenario = { name: 'major_event' as const, until: new Date('2026-12-01T05:00:00Z') };
    const updatedAt = new Date('2026-12-01T04:00:00Z');
    await store.save('sim', { updatedAt, congestion: new Map(), scenario });
    expect((await store.load('sim'))?.scenario).toEqual(scenario);
    await store.save('sim', { updatedAt, congestion: new Map() });
    expect((await store.load('sim'))?.scenario).toBeUndefined();
  });
});

describe('database tracing', () => {
  it('records each query once, with its SQL but never its values', async () => {
    const exporter = new InMemorySpanExporter();
    const stop = registerTracing('itest', new SimpleSpanProcessor({ exporter }));
    const traced = createDatabase(testUrl.toString());
    instrumentPool(traced.pool);
    try {
      await withSpan('parent', {}, async () => {
        await createUserRepository(traced.db).findByEmail('private@example.com');
        await traced.db.transaction(async (tx) => {
          await tx.execute(sql`select 1`);
        });
      });
      const spans = exporter.getFinishedSpans();
      const parent = spans.find((span) => span.name === 'parent');
      const queries = spans.filter((span) => span.name.startsWith('db '));
      expect(queries.map((span) => span.name)).toEqual([
        'db SELECT',
        'db BEGIN',
        'db SELECT',
        'db COMMIT',
      ]);
      for (const span of queries) {
        expect(span.parentSpanContext?.spanId).toBe(parent?.spanContext().spanId);
        expect(JSON.stringify(span.attributes)).not.toContain('private@example.com');
      }
      await expect(traced.db.execute(sql`select * from no_such_table`)).rejects.toThrow();
      expect(exporter.getFinishedSpans().at(-1)?.status.code).toBe(2);
    } finally {
      await traced.close();
      await stop();
    }
  });
});
