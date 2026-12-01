/** Phase 5: health, rate limits, origin and size limits, caching and trace expiry. */
import {
  apiErrorSchema,
  compareResponseSchema,
  healthResponseSchema,
  routeResponseSchema,
} from '@trf/shared';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { DEFAULT_RATE_LIMITS, type RateLimitSettings } from '../http/rate-limit';
import { ResultCache } from '../routing/result-cache';
import { CITY, cityGraph } from '../testing/fixtures';
import { createTestApp, karachi, PASSWORD } from '../testing/test-app';

const errorCode = (body: unknown) => apiErrorSchema.parse(body).error.code;
const point = ({ lat, lng }: { lat: number; lng: number }) => ({ lat, lng });
const trip = { start: point(CITY.a), end: point(CITY.b), algorithm: 'astar' };
const city = () => Promise.resolve(cityGraph());

describe('GET /api/v1/health', () => {
  it('is unhealthy until the road graph is loaded, and starts loading it', async () => {
    const { app } = createTestApp({ graph: city });
    const first = await request(app).get('/api/v1/health');
    expect(first.status).toBe(503);
    expect(healthResponseSchema.parse(first.body)).toMatchObject({
      status: 'degraded',
      db: 'up',
      graph: { loaded: false, nodeCount: 0 },
    });

    const second = await request(app).get('/api/v1/health');
    expect(second.status).toBe(200);
    expect(healthResponseSchema.parse(second.body)).toMatchObject({
      status: 'ok',
      graph: { loaded: true, nodeCount: 4, edgeCount: 8 },
    });
  });

  it('stays unhealthy when no road data has been imported', async () => {
    const { app } = createTestApp({ graph: () => Promise.resolve({ nodes: [], edges: [] }) });
    await request(app).get('/api/v1/health');
    expect((await request(app).get('/api/v1/health')).status).toBe(503);
  });
});

/** Tiny limits, so each one can be reached in a few requests. */
const tiny = (change: Partial<RateLimitSettings>): RateLimitSettings => {
  const generous = Object.fromEntries(
    Object.keys(DEFAULT_RATE_LIMITS).map((name) => [name, { limit: 1000, windowMs: 60_000 }]),
  ) as RateLimitSettings;
  return { ...generous, ...change };
};
const limited = (change: Partial<RateLimitSettings>, trustProxy = 0) =>
  createTestApp({ graph: city, overrides: { rateLimits: tiny(change), trustProxy } });
const two = { limit: 2, windowMs: 60_000 };

describe('rate limiting', () => {
  it('uses stricter limits for compare and auth than for other requests', () => {
    const perMinute = ({ limit, windowMs }: { limit: number; windowMs: number }) =>
      limit / (windowMs / 60_000);
    const { general, route, compare, auth } = DEFAULT_RATE_LIMITS;
    expect(perMinute(compare)).toBeLessThan(perMinute(route));
    expect(perMinute(route)).toBeLessThan(perMinute(general));
    expect(perMinute(auth)).toBeLessThan(perMinute(compare));
  });

  it('answers 429 in the standard error shape, with limit headers', async () => {
    const { app } = limited({ compare: two });
    const compare = () =>
      request(app).post('/api/v1/route/compare').send({ start: trip.start, end: trip.end });
    expect((await compare()).status).toBe(200);
    expect((await compare()).status).toBe(200);
    const refused = await compare();
    expect(refused.status).toBe(429);
    expect(errorCode(refused.body)).toBe('RATE_LIMITED');
    expect(refused.headers['ratelimit-policy']).toContain('compare');
    expect(refused.headers['retry-after']).toBeDefined();
    // The single-route limit is counted separately.
    expect((await request(app).post('/api/v1/route').send(trip)).status).toBe(200);
  });

  it('limits registration and login together', async () => {
    const { app } = limited({ auth: two });
    const attempt = (path: string) =>
      request(app)
        .post(`/api/v1/auth/${path}`)
        .send({ email: 'a@example.com', password: PASSWORD });
    expect((await attempt('register')).status).toBe(201);
    expect((await attempt('login')).status).toBe(200);
    expect((await attempt('login')).status).toBe(429);
    // Reading the session is not an authentication attempt.
    expect((await request(app).get('/api/v1/auth/me')).status).toBe(401);
  });

  it('limits failed logins for one email, whatever address they come from', async () => {
    const testApp = limited({ loginPerEmail: two }, 1);
    await testApp.signUp('victim@example.com');
    let address = 0;
    const login = (password: string, email = 'victim@example.com') =>
      request(testApp.app)
        .post('/api/v1/auth/login')
        .set('x-forwarded-for', `203.0.113.${++address}`)
        .send({ email, password });
    expect((await login(PASSWORD)).status).toBe(200);
    expect((await login('wrong password one')).status).toBe(401);
    expect((await login('wrong password two')).status).toBe(401);
    expect((await login('wrong password three')).status).toBe(429);
    // Other accounts are unaffected.
    expect((await login('wrong password', 'other@example.com')).status).toBe(401);
  });

  it('counts incident reports per user', async () => {
    const testApp = limited({ incidentReport: { limit: 1, windowMs: 60_000 } });
    const first = await testApp.signUp('a@example.com');
    const second = await testApp.signUp('b@example.com');
    const report = (cookie: string) =>
      request(testApp.app)
        .post('/api/v1/incidents')
        .set('cookie', cookie)
        .send({ edgeId: 1, type: 'roadwork' });
    expect((await report(first)).status).toBe(201);
    expect((await report(first)).status).toBe(429);
    expect((await report(second)).status).toBe(201);
  });

  describe('visitors named by the web server', () => {
    const secret = 'a-shared-secret-of-at-least-32-characters';
    const one = { limit: 1, windowMs: 60_000 };
    const build = (proxySecret: string | undefined) =>
      createTestApp({
        graph: city,
        overrides: { rateLimits: tiny({ general: one }), proxySecret },
      }).app;
    const visit = (app: ReturnType<typeof build>, headers: Record<string, string>) =>
      request(app).get('/api/v1/graph/bounds').set(headers);

    it('gives each visitor their own limit when the secret matches', async () => {
      const app = build(secret);
      const from = (ip: string) => visit(app, { 'x-proxy-secret': secret, 'x-client-ip': ip });
      expect((await from('203.0.113.1')).status).toBe(200);
      expect((await from('203.0.113.2')).status).toBe(200);
      expect((await from('203.0.113.1')).status).toBe(429);
    });

    it.each([
      ['no secret', {}],
      ['a wrong secret', { 'x-proxy-secret': 'wrong-secret-wrong-secret-wrong-secret' }],
      ['not an IP address', { 'x-proxy-secret': secret, 'x-client-ip': 'anyone-else' }],
    ])('ignores a claimed address with %s', async (_label, extra) => {
      const app = build(secret);
      expect((await visit(app, {})).status).toBe(200);
      const spoof = await visit(app, { 'x-client-ip': '203.0.113.50', ...extra });
      expect(spoof.status).toBe(429);
    });

    it('ignores every claim when no secret is configured', async () => {
      const app = build(undefined);
      await visit(app, {});
      const spoof = await visit(app, {
        'x-client-ip': '203.0.113.50',
        'x-proxy-secret': secret,
        'x-forwarded-for': '203.0.113.51',
      });
      expect(spoof.status).toBe(429);
    });
  });

  it('never limits health checks', async () => {
    const { app } = limited({ general: { limit: 1, windowMs: 60_000 } });
    await request(app).get('/api/v1/graph/bounds');
    expect((await request(app).get('/api/v1/graph/bounds')).status).toBe(429);
    for (let i = 0; i < 5; i++) {
      expect((await request(app).get('/api/v1/health')).status).not.toBe(429);
    }
  });

  it.each([
    // [trusted proxies, expected status for a second client]
    [1, 200],
    [0, 429],
  ])('with %i trusted proxies, a second client gets %i', async (trustProxy, status) => {
    const { app } = limited({ general: { limit: 1, windowMs: 60_000 } }, trustProxy);
    const from = (address: string) =>
      request(app).get('/api/v1/graph/bounds').set('x-forwarded-for', address);
    expect((await from('203.0.113.1')).status).toBe(200);
    expect((await from('203.0.113.2')).status).toBe(status);
  });
});

describe('origin and body limits', () => {
  const login = (origin?: string) => {
    const pending = request(createTestApp().app).post('/api/v1/auth/logout');
    return origin === undefined ? pending : pending.set('origin', origin);
  };

  it.each([
    ['an allowed origin', 'http://localhost:3000', 204],
    ['no origin (not a browser cross-site request)', undefined, 204],
    ['another website', 'https://evil.example', 403],
    ['a look-alike origin', 'http://localhost:3000.evil.example', 403],
    ['a sandboxed page', 'null', 403],
  ])('handles a write from %s', async (_label, origin, status) => {
    const response = await login(origin);
    expect(response.status).toBe(status);
    if (status === 403) expect(errorCode(response.body)).toBe('ORIGIN_NOT_ALLOWED');
  });

  it('lets other origins read public data (CORS still hides the response)', async () => {
    const response = await request(createTestApp().app)
      .get('/api/v1/graph/bounds')
      .set('origin', 'https://evil.example');
    expect(response.status).toBe(200);
    expect(response.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('rejects bodies over 10 kB', async () => {
    const response = await request(createTestApp().app)
      .post('/api/v1/route')
      .send({ ...trip, padding: 'x'.repeat(11_000) });
    expect(response.status).toBe(413);
    expect(errorCode(response.body)).toBe('PAYLOAD_TOO_LARGE');
  });
});

describe('ResultCache', () => {
  const make = (now: { value: number }) =>
    new ResultCache<string>({ ttlMs: 1000, maxEntries: 2, now: () => now.value });

  it('expires entries and evicts the least recently used', () => {
    const now = { value: 0 };
    const cache = make(now);
    cache.set('a', 'A');
    cache.set('b', 'B');
    expect(cache.get('a')).toBe('A');
    cache.set('c', 'C');
    expect(cache.get('b')).toBeUndefined();
    expect(cache.size).toBe(2);
    now.value = 1000;
    expect(cache.get('a')).toBeUndefined();
  });

  it('stays within its total size, and skips values bigger than that', () => {
    const cache = new ResultCache<string>({
      ttlMs: 1000,
      maxEntries: 10,
      maxWeight: 10,
      weigh: (value) => value.length,
    });
    cache.set('a', 'aaaa');
    cache.set('b', 'bbbb');
    cache.set('c', 'cccc');
    expect(cache.get('a')).toBeUndefined();
    expect(cache.weight).toBe(8);
    cache.set('b', 'bb');
    expect(cache.weight).toBe(6);
    cache.set('huge', 'x'.repeat(11));
    expect(cache.get('huge')).toBeUndefined();
    expect(cache.get('c')).toBe('cccc');
  });

  it('tells apart objects by identity, not content', () => {
    const cache = make({ value: 0 });
    const one = new Map();
    const same = cache.key({ objects: [one], values: [1] });
    expect(cache.key({ objects: [one], values: [1] })).toBe(same);
    expect(cache.key({ objects: [new Map()], values: [1] })).not.toBe(same);
    expect(cache.key({ objects: [one], values: [2] })).not.toBe(same);
  });

  it('stores nothing when the lifetime is zero', () => {
    const cache = new ResultCache<string>({ ttlMs: 0, maxEntries: 5 });
    cache.set('a', 'A');
    expect(cache.get('a')).toBeUndefined();
  });
});

describe('repeated identical queries', () => {
  const setUp = () => createTestApp({ graph: city, start: karachi('01T03:00') });
  type TestApp = ReturnType<typeof setUp>;
  const find = async (testApp: TestApp, body: object = {}) => {
    const response = await request(testApp.app)
      .post('/api/v1/route')
      .send({ ...trip, ...body });
    expect(response.status).toBe(200);
    return routeResponseSchema.parse(response.body);
  };

  it('reuses the search, but still records every query', async () => {
    const testApp = setUp();
    const first = await find(testApp);
    const second = await find(testApp);
    expect([first.cached, second.cached]).toEqual([false, true]);
    expect(second.result.runtimeMs).toBe(first.result.runtimeMs);
    expect(second.queryId).not.toBe(first.queryId);
    expect(testApp.routes.saved).toHaveLength(2);
    const trace = await request(testApp.app).get(`/api/v1/route/${second.queryId}/trace`);
    expect(trace.status).toBe(200);
  });

  it('works out the arrival time for each request', async () => {
    const testApp = setUp();
    const first = await find(testApp);
    testApp.clock.time = new Date(testApp.clock.time.getTime() + 30_000);
    const later = await find(testApp);
    expect(later.cached).toBe(true);
    expect(Date.parse(later.result.eta ?? '') - Date.parse(first.result.eta ?? '')).toBe(30_000);
  });

  it.each([
    ['another algorithm', { algorithm: 'ucs' }],
    ['another mode', { mode: 'shortest' }],
    ['another destination', { end: point(CITY.north) }],
    ['another departure period', { departureTime: karachi('02T08:30').toISOString() }],
  ])('searches again for %s', async (_label, change) => {
    const testApp = setUp();
    await find(testApp);
    expect((await find(testApp, change)).cached).toBe(false);
  });

  it('never serves a route through a road closed since', async () => {
    const testApp = setUp();
    const cookie = await testApp.signUp('a@example.com');
    const before = await find(testApp);
    await request(testApp.app)
      .post('/api/v1/incidents')
      .set('cookie', cookie)
      .send({ edgeId: 1, type: 'closure' });
    const after = await find(testApp);
    expect(after.cached).toBe(false);
    expect(after.result.pathEdgeIds).not.toEqual(before.result.pathEdgeIds);
  });

  it('searches again after live traffic is updated, and after the lifetime', async () => {
    const testApp = setUp();
    await find(testApp);
    await testApp.trafficService.tick((await testApp.snapshot()).trafficRoads);
    expect((await find(testApp)).cached).toBe(false);
    testApp.clock.time = new Date(testApp.clock.time.getTime() + 61_000);
    expect((await find(testApp)).cached).toBe(false);
  });

  it('caches comparisons too', async () => {
    const testApp = setUp();
    const compare = async () =>
      compareResponseSchema.parse(
        (
          await request(testApp.app)
            .post('/api/v1/route/compare')
            .send({ start: trip.start, end: trip.end })
        ).body,
      );
    expect((await compare()).cached).toBe(false);
    const again = await compare();
    expect(again.cached).toBe(true);
    expect(again.results).toHaveLength(5);
  });
});

describe('old search traces', () => {
  it('answers 410 once the animation data has been removed', async () => {
    const testApp = createTestApp({ graph: city });
    await request(testApp.app).post('/api/v1/route').send(trip);
    await expect(testApp.routes.pruneTraces(new Date(Date.now() + 1000))).resolves.toBe(1);
    const response = await request(testApp.app).get('/api/v1/route/1/trace');
    expect(response.status).toBe(410);
    expect(errorCode(response.body)).toBe('TRACE_EXPIRED');
  });

  it('does not disturb the cached copy used by newer queries', async () => {
    const testApp = createTestApp({ graph: city });
    await request(testApp.app).post('/api/v1/route').send(trip);
    await testApp.routes.pruneTraces(new Date(Date.now() + 1000));
    await request(testApp.app).post('/api/v1/route').send(trip);
    const trace = await request(testApp.app).get('/api/v1/route/2/trace');
    expect(trace.status).toBe(200);
  });
});
