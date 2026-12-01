/**
 * The real app wired to in-memory repositories, the real traffic simulator with
 * the seeded hourly profiles, and a clock the test controls.
 */
import { pino } from 'pino';
import request from 'supertest';
import { buildTrafficProfiles } from '../../../../scripts/lib/traffic-profiles';
import { createApp, type AppDependencies } from '../app';
import { createTokenService } from '../auth/tokens';
import { GraphStore, type GraphData } from '../graph/graph-store';
import { IncidentService } from '../incidents/incident-service';
import type { CachedSearch } from '../routes/route-routes';
import { ResultCache } from '../routing/result-cache';
import {
  createSimulatedTrafficProvider,
  type TrafficProfiles,
} from '../traffic/simulated-provider';
import { TrafficService } from '../traffic/traffic-service';
import {
  memoryAdminRepository,
  memoryIncidentRepository,
  memoryRouteRepository,
  memorySavedRouteRepository,
  memoryTrafficStore,
  memoryUserRepository,
} from './fakes';
import { lineGraph } from './fixtures';

export const TEST_SECRET = 'test-secret-that-is-at-least-32-characters-long';
export const PASSWORD = 'a long test password';

/** Karachi is UTC+5 all year. */
export const karachi = (dayAndTime: string): Date => new Date(`2026-12-${dayAndTime}:00+05:00`);

/** The hourly profiles that `npm run seed` writes. */
export function seededProfiles(): TrafficProfiles {
  const profiles = new Map<string, number[]>();
  for (const { roadType, hourOfDay, multiplier } of buildTrafficProfiles()) {
    const hours = profiles.get(roadType) ?? new Array<number>(24).fill(1);
    hours[hourOfDay] = multiplier;
    profiles.set(roadType, hours);
  }
  return profiles as TrafficProfiles;
}

export interface TestAppOptions {
  graph?: () => Promise<GraphData>;
  start?: Date;
  overrides?: Partial<AppDependencies>;
}

export function createTestApp({
  graph = () => Promise.resolve(lineGraph()),
  start = karachi('01T03:00'),
  overrides = {},
}: TestAppOptions = {}) {
  const clock = { time: start };
  const now = () => clock.time;
  const users = memoryUserRepository();
  const routes = memoryRouteRepository();
  const incidents = memoryIncidentRepository();
  const trafficStore = memoryTrafficStore();
  const savedRoutes = memorySavedRouteRepository();
  const tokens = createTokenService(TEST_SECRET);
  const incidentService = new IncidentService(incidents, now);
  const createTrafficService = () =>
    new TrafficService({
      provider: createSimulatedTrafficProvider({
        loadProfiles: () => Promise.resolve(seededProfiles()),
        seed: 1,
      }),
      store: trafficStore,
      staleAfterMs: 10 * 60_000,
      now,
    });
  const trafficService = createTrafficService();
  const graphStore = new GraphStore(graph);

  const app = createApp({
    logger: pino({ level: 'silent' }),
    corsOrigins: ['http://localhost:3000'],
    pingDatabase: () => Promise.resolve(),
    getGraphBounds: () => Promise.resolve({ nodeCount: 0, edgeCount: 0, bounds: null }),
    graphStore,
    routeRepository: routes,
    resultCache: new ResultCache<CachedSearch>({
      ttlMs: 60_000,
      maxEntries: 20,
      now: () => clock.time.getTime(),
    }),
    adminRepository: memoryAdminRepository(users, incidents),
    rateLimits: false,
    trustProxy: 0,
    dfsMaxExpansions: 1000,
    trafficService,
    incidentService,
    savedRoutes,
    geocoder: undefined,
    auth: { users, tokens, cookieSecure: true },
    now,
    ...overrides,
  });

  /** The `name=value` part of a Set-Cookie header, ready to send back. */
  const cookieFrom = (response: { headers: Record<string, unknown> }): string => {
    const header = response.headers['set-cookie'];
    const first: unknown = Array.isArray(header) ? header[0] : header;
    if (typeof first !== 'string') throw new Error('No cookie was set');
    return first.split(';')[0] ?? '';
  };

  /** Registers a user and returns their session cookie. */
  async function signUp(email: string, role: 'user' | 'admin' = 'user'): Promise<string> {
    const response = await request(app)
      .post('/api/v1/auth/register')
      .send({ email, password: PASSWORD });
    if (response.status !== 201) throw new Error(`Sign up failed: ${response.text}`);
    const row = users.rows.find((user) => user.email === email);
    if (row) row.role = role;
    return cookieFrom(response);
  }

  return {
    app,
    clock,
    trafficService,
    snapshot: () => graphStore.get(),
    /** A new service over the same stored state, as after a server restart. */
    restartTraffic: createTrafficService,
    users,
    routes,
    incidents,
    incidentService,
    trafficStore,
    savedRoutes,
    tokens,
    signUp,
    cookieFrom,
  };
}
