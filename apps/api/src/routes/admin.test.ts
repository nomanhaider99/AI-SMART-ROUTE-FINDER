/** Admin-only access, statistics, moderation and traffic scenarios. */
import {
  adminIncidentListResponseSchema,
  adminStatsResponseSchema,
  apiErrorSchema,
  incidentResponseSchema,
  routeResponseSchema,
  trafficResponseSchema,
  trafficScenarioResponseSchema,
} from '@trf/shared';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { CITY, cityGraph } from '../testing/fixtures';
import { createTestApp, karachi } from '../testing/test-app';

const setUp = () =>
  createTestApp({ graph: () => Promise.resolve(cityGraph()), start: karachi('01T03:00') });
type TestApp = ReturnType<typeof setUp>;

const ENDPOINTS = [
  ['get', '/api/v1/admin/stats'],
  ['get', '/api/v1/admin/incidents'],
  ['get', '/api/v1/admin/traffic'],
  ['post', '/api/v1/admin/traffic/simulate'],
] as const;

describe('admin access', () => {
  it.each(ENDPOINTS)('%s %s needs the admin role', async (method, path) => {
    const testApp = setUp();
    const send = (cookie?: string) => {
      const pending = request(testApp.app)[method](path);
      if (cookie) void pending.set('cookie', cookie);
      return method === 'post' ? pending.send({ scenario: 'night' }) : pending;
    };
    expect((await send()).status).toBe(401);
    const user = await send(await testApp.signUp('user@example.com'));
    expect(user.status).toBe(403);
    expect(apiErrorSchema.parse(user.body).error.code).toBe('FORBIDDEN');
    expect((await send(await testApp.signUp('admin@example.com', 'admin'))).status).toBe(200);
  });

  it('stops working as soon as the role is removed', async () => {
    const testApp = setUp();
    const cookie = await testApp.signUp('admin@example.com', 'admin');
    const stats = () => request(testApp.app).get('/api/v1/admin/stats').set('cookie', cookie);
    expect(adminStatsResponseSchema.safeParse((await stats()).body).success).toBe(true);
    const row = testApp.users.rows[0];
    if (row) row.role = 'user';
    expect((await stats()).status).toBe(403);
  });
});

describe('incident moderation', () => {
  it('shows the admin who reported each incident, and its status', async () => {
    const testApp = setUp();
    const reporter = await testApp.signUp('reporter@example.com');
    const admin = await testApp.signUp('admin@example.com', 'admin');
    const report = (edgeId: number, endsAt: string) =>
      request(testApp.app)
        .post('/api/v1/incidents')
        .set('cookie', reporter)
        .send({ edgeId, type: 'closure', endsAt });
    await report(1, karachi('01T03:10').toISOString());
    const second = await report(5, karachi('01T09:00').toISOString());
    await report(7, karachi('01T09:00').toISOString());
    const { id } = incidentResponseSchema.parse(second.body).incident;
    const resolved = await request(testApp.app)
      .delete(`/api/v1/incidents/${id}`)
      .set('cookie', admin);
    expect(resolved.status).toBe(204);

    testApp.clock.time = karachi('01T03:30');
    const response = await request(testApp.app).get('/api/v1/admin/incidents').set('cookie', admin);
    const { incidents } = adminIncidentListResponseSchema.parse(response.body);
    expect(incidents.map((i) => [i.edgeId, i.status])).toEqual([
      [7, 'open'],
      [5, 'resolved'],
      [1, 'ended'],
    ]);
    expect(incidents[0]).toMatchObject({
      reporterEmail: 'reporter@example.com',
      roadName: 'Back Street',
    });
  });
});

describe('traffic scenarios', () => {
  async function signedIn() {
    const testApp = setUp();
    const cookie = await testApp.signUp('admin@example.com', 'admin');
    const simulate = async (body: object) => {
      const response = await request(testApp.app)
        .post('/api/v1/admin/traffic/simulate')
        .set('cookie', cookie)
        .send(body);
      return response;
    };
    return { testApp, cookie, simulate };
  }
  const state = (body: unknown) => trafficScenarioResponseSchema.parse(body);
  const livePath = async (testApp: TestApp) => {
    const response = await request(testApp.app)
      .post('/api/v1/route')
      .send({
        start: { lat: CITY.a.lat, lng: CITY.a.lng },
        end: { lat: CITY.b.lat, lng: CITY.b.lng },
        algorithm: 'astar',
      });
    return routeResponseSchema.parse(response.body);
  };

  it('forces rush hour on live routes in the middle of the night, then restores', async () => {
    const { testApp, simulate } = await signedIn();
    const night = await livePath(testApp);

    const forced = state((await simulate({ scenario: 'rush_hour' })).body);
    expect(forced).toMatchObject({
      scenario: 'rush_hour',
      until: karachi('01T03:30').toISOString(),
      totalEdges: 8,
    });
    const rush = await livePath(testApp);
    expect(rush.result.durationS).toBeGreaterThan(night.result.durationS ?? Infinity);
    expect(rush.result.pathEdgeIds).not.toEqual(night.result.pathEdgeIds);
    expect(rush.cached).toBe(false);

    const traffic = await request(testApp.app).get('/api/v1/traffic?bbox=67,24.8,67.1,24.9');
    expect(trafficResponseSchema.parse(traffic.body).scenario).toBe('rush_hour');

    expect(state((await simulate({ scenario: 'normal' })).body)).toMatchObject({
      scenario: 'normal',
      until: null,
    });
    expect((await livePath(testApp)).result.pathEdgeIds).toEqual(night.result.pathEdgeIds);
  });

  it('ends by itself after the chosen duration', async () => {
    const { testApp, simulate } = await signedIn();
    const night = await livePath(testApp);
    await simulate({ scenario: 'rush_hour', durationMinutes: 5 });
    testApp.clock.time = karachi('01T03:04');
    expect((await livePath(testApp)).result.pathEdgeIds).not.toEqual(night.result.pathEdgeIds);
    testApp.clock.time = karachi('01T03:06');
    expect((await livePath(testApp)).result.pathEdgeIds).toEqual(night.result.pathEdgeIds);
  });

  it('changes live traffic only, not forecasts for other times', async () => {
    const { testApp, simulate } = await signedIn();
    const trafficAt = async (time: Date) =>
      trafficResponseSchema.parse(
        (
          await request(testApp.app).get(
            `/api/v1/traffic?bbox=67,24.8,67.1,24.9&time=${encodeURIComponent(time.toISOString())}`,
          )
        ).body,
      );
    const tomorrowBefore = await trafficAt(karachi('02T03:00'));
    await simulate({ scenario: 'rush_hour' });
    const tomorrowAfter = await trafficAt(karachi('02T03:00'));
    expect(tomorrowAfter).toEqual(tomorrowBefore);
    expect(tomorrowAfter.scenario).toBeNull();
  });

  it('survives a restart, because it is stored', async () => {
    const { testApp, simulate } = await signedIn();
    await simulate({ scenario: 'rush_hour' });
    await expect(testApp.restartTraffic().activeScenario()).resolves.toMatchObject({
      name: 'rush_hour',
    });
  });

  it.each([
    {},
    { scenario: 'apocalypse' },
    { scenario: 'night', durationMinutes: 4 },
    { scenario: 'night', durationMinutes: 241 },
    { scenario: 'night', extra: true },
  ])('rejects %o', async (body) => {
    const { simulate } = await signedIn();
    expect((await simulate(body)).status).toBe(400);
  });
});
