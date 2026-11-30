/** Authentication, sessions and role checks. */
import { apiErrorSchema, incidentResponseSchema, userResponseSchema } from '@trf/shared';
import cookieParser from 'cookie-parser';
import express from 'express';
import { SignJWT } from 'jose';
import { pino } from 'pino';
import { pinoHttp } from 'pino-http';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { requireAuth, requireRole } from '../auth/middleware';
import { createTokenService } from '../auth/tokens';
import { errorHandler } from '../http/errors';
import { memoryUserRepository } from '../testing/fakes';
import { CITY, cityGraph } from '../testing/fixtures';
import { createTestApp, PASSWORD, TEST_SECRET } from '../testing/test-app';

const setUp = () => createTestApp({ graph: () => Promise.resolve(cityGraph()) });
const errorCode = (body: unknown) => apiErrorSchema.parse(body).error.code;
const credentials = { email: 'driver@example.com', password: PASSWORD };

describe('POST /api/v1/auth/register', () => {
  it('creates a user with a hashed password and signs them in', async () => {
    const { app, users } = setUp();
    const response = await request(app)
      .post('/api/v1/auth/register')
      .send({ email: '  Driver@Example.COM ', password: PASSWORD });

    expect(response.status).toBe(201);
    expect(userResponseSchema.parse(response.body).user).toEqual({
      id: 1,
      email: 'driver@example.com',
      role: 'user',
    });
    expect(users.rows[0]?.passwordHash).toMatch(/^\$argon2id\$/);
    expect(response.text).not.toContain('argon2');
    expect(response.text).not.toContain(PASSWORD);
  });

  it('sets an httpOnly, Secure, SameSite=Lax session cookie', async () => {
    const response = await request(setUp().app).post('/api/v1/auth/register').send(credentials);
    const cookie = String(response.headers['set-cookie']);
    expect(cookie).toMatch(/^session=[\w.-]+;/);
    for (const attribute of ['HttpOnly', 'Secure', 'SameSite=Lax', 'Path=/', 'Max-Age=86400']) {
      expect(cookie).toContain(attribute);
    }
    expect(response.text).not.toContain(cookie.slice(8, 40));
  });

  it.each([
    ['a short password', { ...credentials, password: 'short' }],
    ['a huge password', { ...credentials, password: 'x'.repeat(129) }],
    ['a bad email', { ...credentials, email: 'nope' }],
    ['a request for the admin role', { ...credentials, role: 'admin' }],
  ])('rejects %s', async (_label, body) => {
    const { app, users } = setUp();
    const response = await request(app).post('/api/v1/auth/register').send(body);
    expect(response.status).toBe(400);
    expect(users.rows).toEqual([]);
    expect(response.headers['set-cookie']).toBeUndefined();
  });

  it('rejects an email that is already registered, whatever its case', async () => {
    const testApp = setUp();
    await testApp.signUp(credentials.email);
    const response = await request(testApp.app)
      .post('/api/v1/auth/register')
      .send({ ...credentials, email: 'DRIVER@example.com' });
    expect(response.status).toBe(409);
    expect(errorCode(response.body)).toBe('EMAIL_TAKEN');
  });
});

describe('login, me and logout', () => {
  it('logs in, identifies the user, and logs out', async () => {
    const testApp = setUp();
    await testApp.signUp(credentials.email);

    const login = await request(testApp.app).post('/api/v1/auth/login').send(credentials);
    expect(login.status).toBe(200);
    const cookie = testApp.cookieFrom(login);

    const me = await request(testApp.app).get('/api/v1/auth/me').set('cookie', cookie);
    expect(userResponseSchema.parse(me.body).user.email).toBe(credentials.email);

    const logout = await request(testApp.app).post('/api/v1/auth/logout').set('cookie', cookie);
    expect(logout.status).toBe(204);
    expect(String(logout.headers['set-cookie'])).toMatch(/^session=;.*Expires=Thu, 01 Jan 1970/);
  });

  it('answers identically for a wrong password and an unknown email', async () => {
    const testApp = setUp();
    await testApp.signUp(credentials.email);
    const attempt = (body: object) => request(testApp.app).post('/api/v1/auth/login').send(body);
    const wrongPassword = await attempt({ ...credentials, password: 'wrong password!' });
    const unknownEmail = await attempt({ ...credentials, email: 'nobody@example.com' });

    expect(wrongPassword.status).toBe(401);
    expect(unknownEmail.status).toBe(401);
    expect(unknownEmail.body).toEqual(wrongPassword.body);
    expect(wrongPassword.headers['set-cookie']).toBeUndefined();
  });

  const forged = (secret: string, subject: string, expiry = '1h') =>
    new SignJWT()
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(subject)
      .setIssuer('traffic-route-finder')
      .setAudience('traffic-route-finder-web')
      .setExpirationTime(expiry)
      .sign(new TextEncoder().encode(secret));

  it('accepts a correctly signed token (control for the cases below)', async () => {
    const testApp = setUp();
    await testApp.signUp(credentials.email);
    const response = await request(testApp.app)
      .get('/api/v1/auth/me')
      .set('cookie', `session=${await forged(TEST_SECRET, '1')}`);
    expect(response.status).toBe(200);
  });

  const unsigned = [
    Buffer.from('{"alg":"none"}').toString('base64url'),
    Buffer.from('{"sub":"1","exp":9999999999}').toString('base64url'),
    '',
  ].join('.');

  it.each([
    ['no cookie', () => Promise.resolve(undefined)],
    ['garbage', () => Promise.resolve('session=nonsense')],
    ['an unsigned token', () => Promise.resolve(`session=${unsigned}`)],
    [
      'another secret',
      async () => `session=${await forged('another-secret-of-at-least-32-characters', '1')}`,
    ],
    [
      'an expired token',
      async () =>
        `session=${await createTokenService(TEST_SECRET).sign(1, new Date('2020-01-01'))}`,
    ],
    ['a deleted user', async () => `session=${await forged(TEST_SECRET, '999')}`],
    ['a non-numeric subject', async () => `session=${await forged(TEST_SECRET, 'admin')}`],
  ])('rejects %s', async (_label, makeCookie) => {
    const testApp = setUp();
    await testApp.signUp(credentials.email);
    const cookie = await makeCookie();
    const pending = request(testApp.app).get('/api/v1/auth/me');
    const response = await (cookie ? pending.set('cookie', cookie) : pending);
    expect(response.status).toBe(401);
    expect(errorCode(response.body)).toBe('UNAUTHENTICATED');
  });
});

describe('requireAuth and requireRole', () => {
  function guardedApp() {
    const users = memoryUserRepository();
    const tokens = createTokenService(TEST_SECRET);
    const auth = { users, tokens, cookieSecure: true };
    const app = express();
    app.use(pinoHttp({ logger: pino({ level: 'silent' }) }), cookieParser());
    app.get('/admin', requireAuth(auth), requireRole('admin'), (_req, res) => {
      res.json({ ok: true });
    });
    app.get('/misconfigured', requireRole('admin'), (_req, res) => {
      res.json({ ok: true });
    });
    app.use(errorHandler);

    const sessionFor = async (role: 'user' | 'admin') => {
      const user = await users.create(`${role}@example.com`, 'unused');
      if (!user) throw new Error('duplicate');
      user.role = role;
      return { user, cookie: `session=${await tokens.sign(user.id)}` };
    };
    return { app, sessionFor };
  }

  it('answers 401 to anonymous, 403 to users, 200 to admins', async () => {
    const { app, sessionFor } = guardedApp();
    expect((await request(app).get('/admin')).status).toBe(401);

    const user = await sessionFor('user');
    const denied = await request(app).get('/admin').set('cookie', user.cookie);
    expect(denied.status).toBe(403);
    expect(errorCode(denied.body)).toBe('FORBIDDEN');

    const admin = await sessionFor('admin');
    expect((await request(app).get('/admin').set('cookie', admin.cookie)).status).toBe(200);
  });

  it('reads the role from the database, so demotion takes effect at once', async () => {
    const { app, sessionFor } = guardedApp();
    const admin = await sessionFor('admin');
    admin.user.role = 'user';
    expect((await request(app).get('/admin').set('cookie', admin.cookie)).status).toBe(403);
  });

  it('fails closed if requireRole is used without requireAuth', async () => {
    expect((await request(guardedApp().app).get('/misconfigured')).status).toBe(401);
  });
});

describe('incident permissions', () => {
  async function withIncident() {
    const testApp = setUp();
    const owner = await testApp.signUp('owner@example.com');
    const response = await request(testApp.app)
      .post('/api/v1/incidents')
      .set('cookie', owner)
      .send({ edgeId: 1, type: 'closure' });
    const { id } = incidentResponseSchema.parse(response.body).incident;
    return { testApp, owner, path: `/api/v1/incidents/${id}` };
  }

  it('requires a login to report or resolve', async () => {
    const { testApp, path } = await withIncident();
    const post = await request(testApp.app)
      .post('/api/v1/incidents')
      .send({ edgeId: 3, type: 'closure' });
    expect(post.status).toBe(401);
    expect((await request(testApp.app).delete(path)).status).toBe(401);
    expect(testApp.incidents.rows).toHaveLength(1);
    expect(testApp.incidents.rows[0]?.active).toBe(true);
  });

  it('forbids resolving by another user', async () => {
    const { testApp, path } = await withIncident();
    const other = await testApp.signUp('other@example.com');
    const response = await request(testApp.app).delete(path).set('cookie', other);
    expect(response.status).toBe(403);
    expect(testApp.incidents.rows[0]?.active).toBe(true);
  });

  it.each(['owner', 'admin'] as const)('lets the %s resolve it, repeatedly', async (who) => {
    const { testApp, owner, path } = await withIncident();
    const cookie = who === 'owner' ? owner : await testApp.signUp('admin@example.com', 'admin');
    expect((await request(testApp.app).delete(path).set('cookie', cookie)).status).toBe(204);
    expect((await request(testApp.app).delete(path).set('cookie', cookie)).status).toBe(204);
    expect(testApp.incidents.rows[0]?.active).toBe(false);
  });

  it('never reveals who reported an incident, only what the viewer may do', async () => {
    const { testApp, owner, path } = await withIncident();
    const other = await testApp.signUp('other@example.com');
    const admin = await testApp.signUp('admin@example.com', 'admin');
    const view = async (cookie?: string) => {
      const pending = request(testApp.app).get(path);
      const response = await (cookie ? pending.set('cookie', cookie) : pending);
      expect(response.text).not.toMatch(/reportedBy|example\.com/);
      return incidentResponseSchema.parse(response.body).incident;
    };
    expect(await view()).toMatchObject({ mine: false, canResolve: false });
    expect(await view(other)).toMatchObject({ mine: false, canResolve: false });
    expect(await view(owner)).toMatchObject({ mine: true, canResolve: true });
    expect(await view(admin)).toMatchObject({ mine: false, canResolve: true });
  });
});

describe('route history privacy', () => {
  const trip = {
    start: { lat: CITY.a.lat, lng: CITY.a.lng },
    end: { lat: CITY.b.lat, lng: CITY.b.lng },
    algorithm: 'astar',
  };

  it('records the owner of a signed-in search and hides its trace from others', async () => {
    const testApp = setUp();
    const owner = await testApp.signUp('owner@example.com');
    const other = await testApp.signUp('other@example.com');
    const admin = await testApp.signUp('admin@example.com', 'admin');
    await request(testApp.app).post('/api/v1/route').set('cookie', owner).send(trip);
    expect(testApp.routes.saved[0]?.userId).toBe(1);

    const trace = (cookie?: string) => {
      const pending = request(testApp.app).get('/api/v1/route/1/trace');
      return cookie ? pending.set('cookie', cookie) : pending;
    };
    expect((await trace()).status).toBe(404);
    expect((await trace(other)).status).toBe(404);
    expect((await trace(owner)).status).toBe(200);
    expect((await trace(admin)).status).toBe(200);
  });

  it('keeps anonymous searches anonymous, even with a bad cookie', async () => {
    const testApp = setUp();
    const response = await request(testApp.app)
      .post('/api/v1/route')
      .set('cookie', 'session=expired-or-broken')
      .send(trip);
    expect(response.status).toBe(200);
    expect(testApp.routes.saved[0]?.userId).toBeNull();
    expect((await request(testApp.app).get('/api/v1/route/1/trace')).status).toBe(200);
  });
});
