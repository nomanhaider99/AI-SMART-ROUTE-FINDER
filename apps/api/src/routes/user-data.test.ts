/** Saved routes, history, search and node actions. */
import {
  apiErrorSchema,
  historyResponseSchema,
  nodeActionsResponseSchema,
  placeListResponseSchema,
  savedRouteListResponseSchema,
  savedRouteResponseSchema,
} from '@trf/shared';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createNominatimGeocoder, type Geocoder } from '../search/geocoder';
import { createPlaceSearch } from '../search/place-index';
import { CITY, cityGraph } from '../testing/fixtures';
import { createTestApp } from '../testing/test-app';

const setUp = (geocoder?: Geocoder) =>
  createTestApp({
    graph: () => Promise.resolve(cityGraph()),
    overrides: {
      geocoder,
      getGraphBounds: () =>
        Promise.resolve({
          nodeCount: 4,
          edgeCount: 8,
          bounds: { minLat: 24.85, minLng: 67.01, maxLat: 24.87, maxLng: 67.04 },
        }),
    },
  });

const point = ({ lat, lng }: { lat: number; lng: number }) => ({ lat, lng });
const newRoute = {
  name: 'Home to work',
  start: point(CITY.a),
  end: point(CITY.b),
  preferredAlgorithm: 'astar',
  mode: 'fastest',
};
const errorCode = (body: unknown) => apiErrorSchema.parse(body).error.code;

describe('saved routes', () => {
  it('saves, lists newest first, and deletes', async () => {
    const testApp = setUp();
    const cookie = await testApp.signUp('a@example.com');
    const create = (name: string) =>
      request(testApp.app)
        .post('/api/v1/saved-routes')
        .set('cookie', cookie)
        .send({ ...newRoute, name });
    const first = await create('  First  ');
    expect(first.status).toBe(201);
    expect(savedRouteResponseSchema.parse(first.body).savedRoute).toMatchObject({
      ...newRoute,
      name: 'First',
    });
    await create('Second');

    const list = async () => {
      const response = await request(testApp.app).get('/api/v1/saved-routes').set('cookie', cookie);
      return savedRouteListResponseSchema.parse(response.body).savedRoutes.map((r) => r.name);
    };
    await expect(list()).resolves.toEqual(['Second', 'First']);
    const removed = await request(testApp.app)
      .delete('/api/v1/saved-routes/1')
      .set('cookie', cookie);
    expect(removed.status).toBe(204);
    await expect(list()).resolves.toEqual(['Second']);
  });

  it('keeps each user’s routes private', async () => {
    const testApp = setUp();
    const owner = await testApp.signUp('owner@example.com');
    const other = await testApp.signUp('other@example.com');
    await request(testApp.app).post('/api/v1/saved-routes').set('cookie', owner).send(newRoute);

    const list = await request(testApp.app).get('/api/v1/saved-routes').set('cookie', other);
    expect(savedRouteListResponseSchema.parse(list.body).savedRoutes).toEqual([]);
    const removal = await request(testApp.app)
      .delete('/api/v1/saved-routes/1')
      .set('cookie', other);
    expect(removal.status).toBe(404);
    expect(testApp.savedRoutes.rows).toHaveLength(1);
  });

  it.each([
    ['get', '/api/v1/saved-routes'],
    ['post', '/api/v1/saved-routes'],
    ['delete', '/api/v1/saved-routes/1'],
    ['get', '/api/v1/history'],
  ] as const)('requires a login: %s %s', async (method, path) => {
    const response = await request(setUp().app)[method](path);
    expect(response.status).toBe(401);
  });

  it.each([
    { ...newRoute, name: '   ' },
    { ...newRoute, name: 'x'.repeat(81) },
    { ...newRoute, userId: 2 },
    { ...newRoute, start: { lat: 100, lng: 0 } },
  ])('rejects invalid input %#', async (body) => {
    const testApp = setUp();
    const cookie = await testApp.signUp('a@example.com');
    const response = await request(testApp.app)
      .post('/api/v1/saved-routes')
      .set('cookie', cookie)
      .send(body);
    expect(response.status).toBe(400);
  });

  it('limits how many routes one user can save', async () => {
    const testApp = setUp();
    const cookie = await testApp.signUp('a@example.com');
    for (let i = 0; i < 100; i++) await testApp.savedRoutes.create(1, newRoute as never);
    const response = await request(testApp.app)
      .post('/api/v1/saved-routes')
      .set('cookie', cookie)
      .send(newRoute);
    expect(response.status).toBe(409);
    expect(errorCode(response.body)).toBe('SAVED_ROUTE_LIMIT');
  });
});

describe('history', () => {
  it('lists only the user’s own searches, newest first, in pages', async () => {
    const testApp = setUp();
    const mine = await testApp.signUp('a@example.com');
    const theirs = await testApp.signUp('b@example.com');
    const search = (cookie: string | undefined, algorithm: string) => {
      const pending = request(testApp.app).post('/api/v1/route');
      return (cookie ? pending.set('cookie', cookie) : pending).send({
        start: point(CITY.a),
        end: point(CITY.b),
        algorithm,
      });
    };
    await search(mine, 'bfs');
    await search(theirs, 'dfs');
    await search(undefined, 'ucs');
    await search(mine, 'astar');

    const page = async (query: string) => {
      const response = await request(testApp.app)
        .get(`/api/v1/history${query}`)
        .set('cookie', mine);
      return historyResponseSchema.parse(response.body);
    };
    const all = await page('');
    expect(all.total).toBe(2);
    expect(all.items.map((item) => item.algorithm)).toEqual(['astar', 'bfs']);
    expect(all.items[0]?.runs[0]).toMatchObject({ algorithm: 'astar', found: true });
    expect((await page('?limit=1&offset=1')).items.map((i) => i.algorithm)).toEqual(['bfs']);
  });

  it.each(['?limit=0', '?limit=51', '?offset=-1', '?limit='])('rejects %s', async (query) => {
    const testApp = setUp();
    const cookie = await testApp.signUp('a@example.com');
    const response = await request(testApp.app)
      .get(`/api/v1/history${query}`)
      .set('cookie', cookie);
    expect(response.status).toBe(400);
  });
});

describe('node actions (section 1A)', () => {
  it('lists the outgoing edges of a node, and which are closed', async () => {
    const testApp = setUp();
    const actions = async () => {
      const response = await request(testApp.app).get('/api/v1/graph/nodes/1/actions');
      return nodeActionsResponseSchema.parse(response.body);
    };
    const before = await actions();
    expect(before).toMatchObject({ availableCount: 2, maxSpeedKmh: 60, node: { id: 1 } });
    expect(before.actions.map((a) => a.edgeId)).toEqual([1, 5]);

    const cookie = await testApp.signUp('a@example.com');
    await request(testApp.app)
      .post('/api/v1/incidents')
      .set('cookie', cookie)
      .send({ edgeId: 1, type: 'closure' });
    const after = await actions();
    expect(after.availableCount).toBe(1);
    expect(after.actions.find((a) => a.edgeId === 1)?.closed).toBe(true);
  });

  it.each([
    ['999', 404],
    ['abc', 400],
  ])('answers %s with %i', async (id, status) => {
    const response = await request(setUp().app).get(`/api/v1/graph/nodes/${id}/actions`);
    expect(response.status).toBe(status);
  });
});

describe('search', () => {
  const places = async (path: string, testApp = setUp()) => {
    const response = await request(testApp.app).get(path);
    expect(response.status).toBe(200);
    return placeListResponseSchema.parse(response.body).places;
  };

  it('finds streets by name, case-insensitively, prefix matches first', async () => {
    const found = await places('/api/v1/search/streets?q=ST');
    expect(found.map((p) => p.label)).toEqual(['Back Street']);
    const main = await places('/api/v1/search/streets?q=main');
    expect(main[0]).toMatchObject({ label: 'Main Road', source: 'street' });
    expect(main[0]?.lat).toBeCloseTo(CITY.a.lat, 4);
    expect(await places('/api/v1/search/streets?q=zz')).toEqual([]);
  });

  it.each(['', '?q=', '?q=a', `?q=${'x'.repeat(81)}`])('rejects "%s"', async (query) => {
    const response = await request(setUp().app).get(`/api/v1/search/streets${query}`);
    expect(response.status).toBe(400);
  });

  it('uses the geocoder for places, limited to the map area', async () => {
    const search = vi.fn(() => Promise.resolve([]));
    await places('/api/v1/search/places?q=frere+hall', setUp({ search }));
    expect(search).toHaveBeenCalledWith('frere hall', {
      minLat: 24.85,
      minLng: 67.01,
      maxLat: 24.87,
      maxLng: 67.04,
    });
  });

  describe('suggestions while typing', () => {
    const withPlaces = () =>
      createTestApp({
        graph: () => Promise.resolve(cityGraph()),
        overrides: {
          placeSearch: createPlaceSearch(() =>
            Promise.resolve([
              {
                name: 'Main Market',
                altNames: [],
                kind: 'Market',
                detail: 'Market · near Saddar',
                importance: 6,
                lat: 24.86,
                lng: 67.02,
              },
            ]),
          ),
        },
      });

    it('answers from imported places before the road graph is loaded', async () => {
      const found = await places('/api/v1/search/suggest?q=main+mark', withPlaces());
      expect(found).toEqual([
        {
          label: 'Main Market',
          detail: 'Market · near Saddar',
          lat: 24.86,
          lng: 67.02,
          source: 'place',
        },
      ]);
    });

    it('adds street names once the graph is loaded', async () => {
      const testApp = withPlaces();
      await testApp.snapshot();
      const found = await places('/api/v1/search/suggest?q=main', testApp);
      expect(found.map((p) => [p.label, p.source])).toEqual([
        ['Main Market', 'place'],
        ['Main Road', 'street'],
      ]);
    });

    it('still works, with streets only, when no places were imported', async () => {
      const testApp = setUp();
      await testApp.snapshot();
      const found = await places('/api/v1/search/suggest?q=main', testApp);
      expect(found.map((p) => p.source)).toEqual(['street']);
    });

    it('rejects text that is too short', async () => {
      const response = await request(withPlaces().app).get('/api/v1/search/suggest?q=a');
      expect(response.status).toBe(400);
    });
  });

  it('says when place search is switched off', async () => {
    const response = await request(setUp().app).get('/api/v1/search/places?q=hall');
    expect(response.status).toBe(404);
    expect(errorCode(response.body)).toBe('SEARCH_DISABLED');
  });
});

describe('Nominatim geocoder', () => {
  const area = { minLat: 24.7, minLng: 66.9, maxLat: 25, maxLng: 67.2 };
  const reply = (body: unknown, status = 200) =>
    vi.fn<typeof fetch>(() => Promise.resolve(Response.json(body, { status })));
  const geocoder = (fetcher: typeof fetch, minIntervalMs = 0) =>
    createNominatimGeocoder({
      url: 'https://geocoder.invalid/search',
      userAgent: 'test-agent',
      fetch: fetcher,
      minIntervalMs,
    });

  it('sends a bounded query with a User-Agent and shortens names', async () => {
    const fetcher = reply([
      {
        lat: '24.85',
        lon: '67.03',
        display_name: 'Frere Hall, Fatima Jinnah Road, Saddar, Karachi',
      },
    ]);
    await expect(geocoder(fetcher).search('frere', area)).resolves.toEqual([
      {
        label: 'Frere Hall',
        detail: 'Fatima Jinnah Road, Saddar, Karachi',
        lat: 24.85,
        lng: 67.03,
        source: 'osm',
      },
    ]);
    const [url, init] = fetcher.mock.calls[0] ?? [];
    const target = url instanceof URL ? url : new URL('http://missing.invalid');
    expect(target.searchParams.get('viewbox')).toBe('66.9,25,67.2,24.7');
    expect(target.searchParams.get('bounded')).toBe('1');
    expect(new Headers(init?.headers).get('user-agent')).toBe('test-agent');
  });

  it('caches repeated searches', async () => {
    const fetcher = reply([]);
    const service = geocoder(fetcher);
    await service.search('saddar', area);
    await service.search('Saddar', area);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('spaces requests at least the minimum interval apart', async () => {
    const times: number[] = [];
    const fetcher = vi.fn<typeof fetch>(() => {
      times.push(Date.now());
      return Promise.resolve(Response.json([]));
    });
    const service = geocoder(fetcher, 60);
    await Promise.all([service.search('one', area), service.search('two', area)]);
    expect((times[1] ?? 0) - (times[0] ?? 0)).toBeGreaterThanOrEqual(55);
  });

  it('refuses a long backlog instead of queueing without limit', async () => {
    const service = geocoder(reply([]), 20);
    const outcomes = await Promise.allSettled(
      Array.from({ length: 8 }, (_, i) => service.search(`query ${i}`, area)),
    );
    expect(outcomes.filter((o) => o.status === 'rejected')).toHaveLength(3);
  });

  it.each([
    ['an error status', reply({}, 503)],
    ['an unexpected body', reply({ nope: true })],
    ['a network failure', vi.fn<typeof fetch>(() => Promise.reject(new Error('offline')))],
  ])('reports %s as unavailable', async (_label, fetcher) => {
    await expect(geocoder(fetcher).search('x y', area)).rejects.toMatchObject({
      status: 502,
      code: 'SEARCH_UNAVAILABLE',
    });
  });
});
