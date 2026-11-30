import { SEARCH_ALGORITHMS } from '@trf/routing-core';
import {
  ALGORITHMS,
  apiErrorSchema,
  compareResponseSchema,
  routeResponseSchema,
  snappedPointSchema,
  traceResponseSchema,
} from '@trf/shared';
import { pino } from 'pino';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../app';
import { GraphStore, type GraphData } from '../graph/graph-store';
import {
  lineGraph,
  memoryRouteRepository,
  NODES,
  type MemoryRouteRepository,
} from '../testing/fixtures';

let repository: MemoryRouteRepository;

const build = (load: () => Promise<GraphData> = () => Promise.resolve(lineGraph())) =>
  createApp({
    logger: pino({ level: 'silent' }),
    corsOrigins: ['http://localhost:3000'],
    pingDatabase: () => Promise.resolve(),
    getGraphBounds: () => Promise.resolve({ nodeCount: 0, edgeCount: 0, bounds: null }),
    graphStore: new GraphStore(load),
    routeRepository: repository,
    dfsMaxExpansions: 1000,
  });

beforeEach(() => {
  repository = memoryRouteRepository();
});

const point = ({ lat, lng }: { lat: number; lng: number }) => ({ lat, lng });
const westToEast = { start: point(NODES.west), end: point(NODES.east) };
const errorCode = (body: unknown) => apiErrorSchema.parse(body).error.code;

it('the shared algorithm list matches the routing core', () => {
  expect(Object.keys(SEARCH_ALGORITHMS)).toEqual([...ALGORITHMS]);
});

describe('GET /api/v1/graph/nearest', () => {
  it('snaps a point to the nearest node', async () => {
    const response = await request(build()).get('/api/v1/graph/nearest?lat=24.8501&lng=67.0099');
    expect(response.status).toBe(200);
    const body = snappedPointSchema.parse(response.body);
    expect(body).toMatchObject({ nodeId: NODES.middle.id, lat: 24.85, lng: 67.01 });
    expect(body.snapDistanceM).toBeGreaterThan(0);
  });

  it.each([
    '',
    '?lat=24.85',
    '?lat=&lng=67',
    '?lat=abc&lng=67',
    '?lat=91&lng=67',
    '?lat=24&lat=25&lng=67',
  ])('rejects the query "%s"', async (query) => {
    const response = await request(build()).get(`/api/v1/graph/nearest${query}`);
    expect(response.status).toBe(400);
    expect(errorCode(response.body)).toBe('VALIDATION_ERROR');
  });

  it('answers 422 far from any road', async () => {
    const response = await request(build()).get('/api/v1/graph/nearest?lat=24.5&lng=67');
    expect(response.status).toBe(422);
    expect(errorCode(response.body)).toBe('NO_NEARBY_ROAD');
  });

  it.each([
    ['GRAPH_EMPTY', () => Promise.resolve({ nodes: [], edges: [] })],
    ['GRAPH_UNAVAILABLE', () => Promise.reject(new Error('secret connection string'))],
  ])('answers 503 %s', async (code, load) => {
    const response = await request(build(load)).get('/api/v1/graph/nearest?lat=24.85&lng=67');
    expect(response.status).toBe(503);
    expect(errorCode(response.body)).toBe(code);
    expect(response.text).not.toContain('secret');
  });
});

describe('POST /api/v1/route', () => {
  it('returns the path, cost, distance, ETA and statistics', async () => {
    const response = await request(build())
      .post('/api/v1/route')
      .send({ ...westToEast, algorithm: 'astar', departureTime: '2026-12-01T08:30:00+05:00' });

    expect(response.status).toBe(200);
    const body = routeResponseSchema.parse(response.body);
    expect(body).toMatchObject({
      queryId: 1,
      mode: 'fastest',
      departureTime: '2026-12-01T03:30:00.000Z',
      trafficApplied: false,
      start: { nodeId: 1 },
      end: { nodeId: 3 },
    });
    const { result } = body;
    expect(result).toMatchObject({
      algorithm: 'astar',
      found: true,
      stopReason: 'goal',
      costUnit: 's',
      path: [1, 2, 3],
      pathEdgeIds: [1, 3],
      geometry: [
        [24.85, 67.0],
        [24.85, 67.01],
        [24.85, 67.02],
      ],
    });
    // 36 km/h is 10 m/s.
    expect(result.cost).toBeCloseTo((result.distanceM ?? 0) / 10, 6);
    expect(result.durationS).toBeCloseTo(result.cost ?? 0, 6);
    expect(Date.parse(result.eta ?? '') - Date.parse(body.departureTime)).toBeCloseTo(
      (result.durationS ?? 0) * 1000,
      -1,
    );
  });

  it('costs metres in shortest mode and still reports a travel time', async () => {
    const response = await request(build())
      .post('/api/v1/route')
      .send({ ...westToEast, algorithm: 'ucs', mode: 'shortest' });
    const { result } = routeResponseSchema.parse(response.body);
    expect(result.costUnit).toBe('m');
    expect(result.cost).toBeCloseTo(result.distanceM ?? 0, 6);
    expect(result.durationS).toBeCloseTo((result.distanceM ?? 0) / 10, 6);
  });

  it('persists the query and its run', async () => {
    await request(build())
      .post('/api/v1/route')
      .send({ ...westToEast, algorithm: 'bfs' });
    expect(repository.saved).toHaveLength(1);
    expect(repository.saved[0]).toMatchObject({
      startNode: 1,
      endNode: 3,
      algorithm: 'bfs',
      mode: 'fastest',
      runs: [{ algorithm: 'bfs', found: true, path: [1, 2, 3], exploredOrder: [1, 2, 3] }],
    });
  });

  it('handles identical start and destination', async () => {
    const response = await request(build())
      .post('/api/v1/route')
      .send({ start: point(NODES.west), end: point(NODES.west), algorithm: 'astar' });
    expect(routeResponseSchema.parse(response.body).result).toMatchObject({
      found: true,
      cost: 0,
      distanceM: 0,
      durationS: 0,
      path: [1],
      pathEdgeIds: [],
      geometry: [[24.85, 67.0]],
    });
  });

  it('reports an unreachable destination with null totals', async () => {
    const response = await request(build())
      .post('/api/v1/route')
      .send({ start: point(NODES.west), end: point(NODES.exitOnly), algorithm: 'ucs' });
    expect(response.status).toBe(200);
    expect(routeResponseSchema.parse(response.body).result).toMatchObject({
      found: false,
      stopReason: 'unreachable',
      cost: null,
      distanceM: null,
      durationS: null,
      eta: null,
      path: [],
      geometry: [],
    });
    expect(repository.saved[0]?.runs[0]).toMatchObject({ pathCost: null, distanceM: null });
  });

  it.each([
    ['an empty body', {}],
    ['an unknown algorithm', { ...westToEast, algorithm: 'dijkstra' }],
    ['no algorithm', westToEast],
    ['an unknown mode', { ...westToEast, algorithm: 'bfs', mode: 'scenic' }],
    ['string coordinates', { ...westToEast, start: { lat: '24', lng: 67 }, algorithm: 'bfs' }],
    ['a latitude out of range', { ...westToEast, end: { lat: 100, lng: 67 }, algorithm: 'bfs' }],
    [
      'a time without an offset',
      { ...westToEast, algorithm: 'bfs', departureTime: '2026-12-01T08:30:00' },
    ],
    ['an unknown field', { ...westToEast, algorithm: 'bfs', userId: 1 }],
  ])('rejects %s', async (_label, body) => {
    const response = await request(build()).post('/api/v1/route').send(body);
    expect(response.status).toBe(400);
    expect(errorCode(response.body)).toBe('VALIDATION_ERROR');
    expect(repository.saved).toEqual([]);
  });

  it('rejects a request that is not JSON', async () => {
    const response = await request(build()).post('/api/v1/route').type('text').send('hello');
    expect(response.status).toBe(400);
  });

  it('says which point is too far from a road', async () => {
    const response = await request(build())
      .post('/api/v1/route')
      .send({ start: point(NODES.west), end: { lat: 25.5, lng: 67 }, algorithm: 'bfs' });
    expect(response.status).toBe(422);
    expect(apiErrorSchema.parse(response.body).error.message).toContain('destination');
  });

  it('answers 500 without details when saving fails', async () => {
    repository.save = () => Promise.reject(new Error('constraint secret_detail'));
    const response = await request(build())
      .post('/api/v1/route')
      .send({ ...westToEast, algorithm: 'bfs' });
    expect(response.status).toBe(500);
    expect(response.text).not.toContain('secret_detail');
  });
});

describe('POST /api/v1/route/compare', () => {
  it('returns one result per algorithm and saves them under one query', async () => {
    const response = await request(build()).post('/api/v1/route/compare').send(westToEast);
    expect(response.status).toBe(200);
    const body = compareResponseSchema.parse(response.body);
    expect(body.results.map((r) => r.algorithm)).toEqual([...ALGORITHMS]);
    expect(body.results.every((r) => r.found)).toBe(true);

    const costOf = (name: string) => body.results.find((r) => r.algorithm === name)?.cost;
    expect(costOf('astar')).toBeCloseTo(costOf('ucs') ?? Number.NaN, 9);

    expect(repository.saved).toHaveLength(1);
    expect(repository.saved[0]?.algorithm).toBe('compare');
    expect(repository.saved[0]?.runs).toHaveLength(5);
  });

  it('does not accept an algorithm', async () => {
    const response = await request(build())
      .post('/api/v1/route/compare')
      .send({ ...westToEast, algorithm: 'bfs' });
    expect(response.status).toBe(400);
  });
});

describe('GET /api/v1/route/:id/trace', () => {
  const app = async (path: 'route' | 'route/compare') => {
    const server = build();
    await request(server)
      .post(`/api/v1/${path}`)
      .send(path === 'route' ? { ...westToEast, algorithm: 'astar' } : westToEast);
    return server;
  };

  it('returns the explored order with coordinates', async () => {
    const response = await request(await app('route/compare')).get(
      '/api/v1/route/1/trace?algorithm=bfs',
    );
    expect(response.status).toBe(200);
    expect(traceResponseSchema.parse(response.body)).toEqual({
      queryId: 1,
      algorithm: 'bfs',
      nodesExpanded: 3,
      exploredOrder: [1, 2, 3],
      coordinates: [
        [24.85, 67.0],
        [24.85, 67.01],
        [24.85, 67.02],
      ],
    });
  });

  it('does not need ?algorithm= when only one ran', async () => {
    const response = await request(await app('route')).get('/api/v1/route/1/trace');
    expect(traceResponseSchema.parse(response.body).algorithm).toBe('astar');
  });

  it.each([
    ['route/compare', '/1/trace', 400, 'ALGORITHM_REQUIRED'],
    ['route', '/1/trace?algorithm=bfs', 404, 'RUN_NOT_FOUND'],
    ['route', '/999/trace', 404, 'QUERY_NOT_FOUND'],
    ['route', '/abc/trace', 400, 'VALIDATION_ERROR'],
    ['route', '/0/trace', 400, 'VALIDATION_ERROR'],
    ['route', '/99999999999/trace', 400, 'VALIDATION_ERROR'],
    ['route', '/1/trace?algorithm=nope', 400, 'VALIDATION_ERROR'],
  ] as const)('after %s, GET %s answers %i %s', async (setup, path, status, code) => {
    const response = await request(await app(setup)).get(`/api/v1/route${path}`);
    expect(response.status).toBe(status);
    expect(errorCode(response.body)).toBe(code);
  });
});
