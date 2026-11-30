/**
 * The Phase 3 "done when" behaviours, through the HTTP API: routes and ETAs
 * change with the time of day, and closures force a different route.
 */
import {
  apiErrorSchema,
  incidentListResponseSchema,
  incidentResponseSchema,
  routeResponseSchema,
  compareResponseSchema,
  type CreateIncidentRequest,
  type RouteResponse,
} from '@trf/shared';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { CITY, cityGraph } from '../testing/fixtures';
import { createTestApp, karachi } from '../testing/test-app';

const MAIN_ROAD = [1, 3];
const BACK_STREET = [5, 7];

const setUp = (start = karachi('01T03:00')) =>
  createTestApp({ graph: () => Promise.resolve(cityGraph()), start });
type TestApp = ReturnType<typeof setUp>;

const point = ({ lat, lng }: { lat: number; lng: number }) => ({ lat, lng });
const aToB = { start: point(CITY.a), end: point(CITY.b) };
const bToA = { start: point(CITY.b), end: point(CITY.a) };

async function route(
  { app }: TestApp,
  options: { departureTime?: Date; mode?: 'fastest' | 'shortest'; trip?: typeof aToB } = {},
): Promise<RouteResponse> {
  const { departureTime, mode = 'fastest', trip = aToB } = options;
  const response = await request(app)
    .post('/api/v1/route')
    .send({
      ...trip,
      mode,
      algorithm: 'astar',
      ...(departureTime ? { departureTime: departureTime.toISOString() } : {}),
    });
  expect(response.status).toBe(200);
  return routeResponseSchema.parse(response.body);
}

const report = ({ app }: TestApp, cookie: string, body: CreateIncidentRequest) =>
  request(app).post('/api/v1/incidents').set('cookie', cookie).send(body);

describe('time of day', () => {
  const night = karachi('02T03:00');
  const rush = karachi('02T08:30');

  it('gives a different route and a later ETA at rush hour than at night', async () => {
    const testApp = setUp();
    const atNight = await route(testApp, { departureTime: night });
    const atRush = await route(testApp, { departureTime: rush });

    expect(atNight.result.pathEdgeIds).toEqual(MAIN_ROAD);
    expect(atRush.result.pathEdgeIds).toEqual(BACK_STREET);
    expect(atNight.trafficSource).toBe('forecast');
    expect(atRush.result.durationS).toBeGreaterThan(atNight.result.durationS ?? Infinity);
    const tripMs = (r: RouteResponse) =>
      Date.parse(r.result.eta ?? '') - Date.parse(r.departureTime);
    expect(tripMs(atRush)).toBeGreaterThan(tripMs(atNight));
  });

  it('uses the traffic of the requested time, not of the current time', async () => {
    // The clock says rush hour, but the trip is planned for the night, and back.
    const duringRush = setUp(karachi('01T08:30'));
    expect((await route(duringRush, { departureTime: night })).result.pathEdgeIds).toEqual(
      MAIN_ROAD,
    );
    const duringNight = setUp(karachi('01T03:00'));
    expect((await route(duringNight, { departureTime: rush })).result.pathEdgeIds).toEqual(
      BACK_STREET,
    );
  });

  it('uses live traffic for a departure within 15 minutes of now', async () => {
    const testApp = setUp(karachi('01T08:30'));
    const now = await route(testApp);
    expect(now.trafficSource).toBe('live');
    expect(now.result.pathEdgeIds).toEqual(BACK_STREET);
    const soon = await route(testApp, { departureTime: karachi('01T08:44') });
    expect(soon.trafficSource).toBe('live');
    const later = await route(testApp, { departureTime: karachi('01T08:50') });
    expect(later.trafficSource).toBe('forecast');
  });

  it('keeps the same shortest path at any hour, but changes its ETA', async () => {
    const testApp = setUp();
    const atNight = await route(testApp, { departureTime: night, mode: 'shortest' });
    const atRush = await route(testApp, { departureTime: rush, mode: 'shortest' });
    expect(atRush.result.pathEdgeIds).toEqual(atNight.result.pathEdgeIds);
    expect(atRush.result.cost).toBe(atNight.result.cost);
    expect(atRush.result.durationS).toBeGreaterThan(atNight.result.durationS ?? Infinity);
  });

  it('keeps A* optimal under rush-hour traffic in both modes', async () => {
    const { app } = setUp();
    for (const mode of ['fastest', 'shortest']) {
      const response = await request(app)
        .post('/api/v1/route/compare')
        .send({ ...aToB, mode, departureTime: rush.toISOString() });
      const { results } = compareResponseSchema.parse(response.body);
      const cost = (name: string) => results.find((r) => r.algorithm === name)?.cost;
      expect(cost('astar')).toBeCloseTo(cost('ucs') ?? Number.NaN, 9);
    }
  });
});

describe('road closures', () => {
  it('force a different route as soon as they are reported, until resolved', async () => {
    const testApp = setUp();
    const cookie = await testApp.signUp('driver@example.com');
    const before = await route(testApp);
    expect(before.result.pathEdgeIds).toEqual(MAIN_ROAD);

    const created = await report(testApp, cookie, { edgeId: 1, type: 'closure' });
    expect(created.status).toBe(201);
    const { incident } = incidentResponseSchema.parse(created.body);
    expect(incident.affectedEdgeIds).toEqual([1, 2]);

    const during = await route(testApp);
    expect(during.result.pathEdgeIds).toEqual(BACK_STREET);
    expect(during.result.durationS).toBeGreaterThan(before.result.durationS ?? Infinity);

    const resolved = await request(testApp.app)
      .delete(`/api/v1/incidents/${incident.id}`)
      .set('cookie', cookie);
    expect(resolved.status).toBe(204);
    expect((await route(testApp)).result.pathEdgeIds).toEqual(MAIN_ROAD);
  });

  it.each(['shortest', 'fastest'] as const)('apply to %s mode', async (mode) => {
    const testApp = setUp();
    const cookie = await testApp.signUp('driver@example.com');
    await report(testApp, cookie, { edgeId: 3, type: 'closure' });
    expect((await route(testApp, { mode })).result.pathEdgeIds).toEqual(BACK_STREET);
  });

  it('are excluded from every algorithm', async () => {
    const testApp = setUp();
    const cookie = await testApp.signUp('driver@example.com');
    await report(testApp, cookie, { edgeId: 1, type: 'closure' });
    const response = await request(testApp.app).post('/api/v1/route/compare').send(aToB);
    for (const result of compareResponseSchema.parse(response.body).results) {
      expect(result.pathEdgeIds).not.toContain(1);
    }
  });

  it('can make a destination unreachable', async () => {
    const testApp = setUp();
    const cookie = await testApp.signUp('driver@example.com');
    await report(testApp, cookie, { edgeId: 1, type: 'closure' });
    await report(testApp, cookie, { edgeId: 5, type: 'closure' });
    expect((await route(testApp)).result).toMatchObject({
      found: false,
      stopReason: 'unreachable',
    });
  });

  it('close both directions by default', async () => {
    const testApp = setUp();
    const cookie = await testApp.signUp('driver@example.com');
    await report(testApp, cookie, { edgeId: 1, type: 'closure' });
    expect((await route(testApp, { trip: bToA })).result.pathEdgeIds).toEqual([8, 6]);
  });

  it('can close one direction only', async () => {
    const testApp = setUp();
    const cookie = await testApp.signUp('driver@example.com');
    await report(testApp, cookie, { edgeId: 1, type: 'closure', bothDirections: false });
    expect((await route(testApp)).result.pathEdgeIds).toEqual(BACK_STREET);
    expect((await route(testApp, { trip: bToA })).result.pathEdgeIds).toEqual([4, 2]);
  });

  it('stop applying at ends_at, even before the cleanup job runs', async () => {
    const testApp = setUp();
    const cookie = await testApp.signUp('driver@example.com');
    await report(testApp, cookie, {
      edgeId: 1,
      type: 'closure',
      endsAt: karachi('01T03:30').toISOString(),
    });
    testApp.clock.time = karachi('01T03:29');
    expect((await route(testApp)).result.pathEdgeIds).toEqual(BACK_STREET);

    testApp.clock.time = karachi('01T03:30');
    expect((await route(testApp)).result.pathEdgeIds).toEqual(MAIN_ROAD);
    const list = await request(testApp.app).get('/api/v1/incidents');
    expect(incidentListResponseSchema.parse(list.body).incidents).toEqual([]);
    expect(testApp.incidents.rows[0]?.active).toBe(true);

    await expect(testApp.incidentService.expire()).resolves.toBe(1);
    expect(testApp.incidents.rows[0]?.active).toBe(false);
  });

  it('apply only to departures while they are in force', async () => {
    const testApp = setUp();
    const cookie = await testApp.signUp('driver@example.com');
    // Scheduled for the following night, 02:00 to 04:00.
    await report(testApp, cookie, {
      edgeId: 1,
      type: 'closure',
      startsAt: karachi('02T02:00').toISOString(),
      endsAt: karachi('02T04:00').toISOString(),
    });
    expect((await route(testApp)).result.pathEdgeIds).toEqual(MAIN_ROAD);
    const during = await route(testApp, { departureTime: karachi('02T03:00') });
    expect(during.result.pathEdgeIds).toEqual(BACK_STREET);
    const after = await route(testApp, { departureTime: karachi('02T04:00') });
    expect(after.result.pathEdgeIds).toEqual(MAIN_ROAD);
  });
});

describe('accidents and roadworks', () => {
  it.each([
    ['accident', 2],
    ['roadwork', 1.5],
  ] as const)('slow the road down without closing it (%s: x%f)', async (type, factor) => {
    const testApp = setUp();
    const cookie = await testApp.signUp('driver@example.com');
    const onlyMain = { mode: 'shortest' } as const;
    const before = await route(testApp, onlyMain);
    await report(testApp, cookie, { edgeId: 1, type });
    await report(testApp, cookie, { edgeId: 3, type });
    const after = await route(testApp, onlyMain);
    expect(after.result.pathEdgeIds).toEqual(MAIN_ROAD);
    expect(after.result.durationS).toBeCloseTo((before.result.durationS ?? 0) * factor, 6);
  });

  it('do not stack: the largest slowdown applies, and a closure beats both', async () => {
    const testApp = setUp();
    const cookie = await testApp.signUp('driver@example.com');
    const shortest = { mode: 'shortest' } as const;
    const before = await route(testApp, shortest);
    for (const edgeId of [1, 3]) {
      await report(testApp, cookie, { edgeId, type: 'roadwork' });
      await report(testApp, cookie, { edgeId, type: 'accident' });
    }
    const slowed = await route(testApp, shortest);
    expect(slowed.result.durationS).toBeCloseTo((before.result.durationS ?? 0) * 2, 6);

    await report(testApp, cookie, { edgeId: 1, type: 'closure' });
    expect((await route(testApp, shortest)).result.pathEdgeIds).toEqual(BACK_STREET);
  });

  it('can reroute the fastest path', async () => {
    const testApp = setUp(karachi('01T03:00'));
    const cookie = await testApp.signUp('driver@example.com');
    for (const edgeId of [1, 3]) await report(testApp, cookie, { edgeId, type: 'accident' });
    expect((await route(testApp)).result.pathEdgeIds).toEqual(BACK_STREET);
  });
});

describe('incident validation', () => {
  it.each([
    ['an unknown type', { edgeId: 1, type: 'flood' }, 400],
    ['no edge', { type: 'closure' }, 400],
    ['a negative edge', { edgeId: -1, type: 'closure' }, 400],
    ['an unknown edge', { edgeId: 999, type: 'closure' }, 404],
    ['a time without offset', { edgeId: 1, type: 'closure', endsAt: '2026-12-01T05:00:00' }, 400],
    ['an end in the past', { edgeId: 1, type: 'closure', endsAt: '2026-11-01T05:00:00Z' }, 400],
    [
      'an end before the start',
      {
        edgeId: 1,
        type: 'closure',
        startsAt: '2026-12-02T05:00:00Z',
        endsAt: '2026-12-02T04:00:00Z',
      },
      400,
    ],
    ['more than 7 days', { edgeId: 1, type: 'closure', endsAt: '2026-12-20T00:00:00Z' }, 400],
    [
      'a start over 30 days ahead',
      { edgeId: 1, type: 'closure', startsAt: '2027-03-01T00:00:00Z' },
      400,
    ],
    ['a forged reporter', { edgeId: 1, type: 'closure', reportedBy: 1 }, 400],
  ])('rejects %s', async (_label, body, status) => {
    const testApp = setUp();
    const cookie = await testApp.signUp('driver@example.com');
    const response = await request(testApp.app)
      .post('/api/v1/incidents')
      .set('cookie', cookie)
      .send(body);
    expect(response.status).toBe(status);
    expect(apiErrorSchema.safeParse(response.body).success).toBe(true);
    expect(testApp.incidents.rows).toEqual([]);
  });

  it('defaults to starting now and lasting two hours', async () => {
    const testApp = setUp();
    const cookie = await testApp.signUp('driver@example.com');
    const response = await report(testApp, cookie, { edgeId: 1, type: 'closure' });
    expect(incidentResponseSchema.parse(response.body).incident).toMatchObject({
      startsAt: karachi('01T03:00').toISOString(),
      endsAt: karachi('01T05:00').toISOString(),
      bothDirections: true,
      active: true,
      roadName: 'Main Road',
    });
  });

  it.each([
    ['/999', 404],
    ['/abc', 400],
  ])('GET /incidents%s answers %i', async (path, status) => {
    const response = await request(setUp().app).get(`/api/v1/incidents${path}`);
    expect(response.status).toBe(status);
  });
});
