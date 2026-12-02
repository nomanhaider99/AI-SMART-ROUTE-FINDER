import { sql } from 'drizzle-orm';
import cron from 'node-cron';
import { pino } from 'pino';
import { createApp } from './app';
import { createTokenService } from './auth/tokens';
import { createUserRepository } from './auth/user-repository';
import { createIncidentRepository } from './incidents/incident-repository';
import { IncidentService } from './incidents/incident-service';
import { createSimulatedTrafficProvider } from './traffic/simulated-provider';
import { createTrafficJob } from './traffic/traffic-job';
import { createSavedRouteRepository } from './saved/saved-route-repository';
import { createNominatimGeocoder } from './search/geocoder';
import { createAdminRepository } from './admin/admin-repository';
import { DEFAULT_RATE_LIMITS } from './http/rate-limit';
import { instrumentPool } from './observability/db-tracing';
import { resolveTraceExporter, startTracing } from './observability/tracing';
import { ResultCache } from './routing/result-cache';
import { RESULT_CACHE_MAX_WEIGHT, weighSearch, type CachedSearch } from './routes/route-routes';
import { createLiveTrafficStore, loadTrafficProfiles } from './traffic/traffic-repository';
import { TrafficService } from './traffic/traffic-service';
import { apiEnvSchema } from './config/api-env';
import { loadEnv } from './config/load-env';
import { createDatabase } from './db/client';
import { getGraphBounds, loadGraphData } from './graph/graph-repository';
import { GraphStore } from './graph/graph-store';
import { createRouteRepository } from './routing/route-repository';

const env = loadEnv(apiEnvSchema);
const traceExporter = resolveTraceExporter(env);
const stopTracing = startTracing(env.OTEL_SERVICE_NAME, traceExporter);

const logger = pino({
  level: env.LOG_LEVEL,
  redact: [
    'req.headers.authorization',
    'req.headers.cookie',
    'req.headers["x-proxy-secret"]',
    'res.headers["set-cookie"]',
  ],
  ...(env.NODE_ENV === 'development' ? { transport: { target: 'pino-pretty' } } : {}),
});

if (env.NODE_ENV === 'production' && !env.PROXY_SECRET) {
  logger.warn(
    'PROXY_SECRET is not set: every visitor arriving through the web proxy shares one rate limit',
  );
}

const database = createDatabase(env.DATABASE_URL, (error) => {
  // pg attaches the whole client (user, host, cancel key) to this error; log only the message.
  logger.error({ reason: error.message }, 'Idle database connection failed');
});
instrumentPool(database.pool);

const graphStore = new GraphStore(() => loadGraphData(database.db), {
  onLoaded: ({ graph }, milliseconds) => {
    logger.info(
      `Road graph loaded: ${graph.nodeCount} nodes, ${graph.edgeCount} edges in ${Math.round(milliseconds)} ms`,
    );
  },
  onError: (error) => {
    logger.error({ reason: error instanceof Error ? error.message : error }, 'Graph load failed');
  },
});

const incidentService = new IncidentService(createIncidentRepository(database.db));

const trafficService = new TrafficService({
  provider: createSimulatedTrafficProvider({
    loadProfiles: () => loadTrafficProfiles(database.db),
    seed: env.TRAFFIC_SEED,
  }),
  store: createLiveTrafficStore(database.db),
  staleAfterMs: 2 * env.TRAFFIC_TICK_MINUTES * 60_000,
  onStoreError: (error) => {
    logger.error(
      { reason: error instanceof Error ? error.message : error },
      'Could not read or save live traffic',
    );
  },
});

const routeRepository = createRouteRepository(database.db);
const retentionMs = env.TRACE_RETENTION_DAYS * 24 * 60 * 60_000;

const runTrafficJob = createTrafficJob({
  graphStore,
  trafficService,
  incidentService,
  logger,
  ...(retentionMs > 0
    ? { pruneTraces: () => routeRepository.pruneTraces(new Date(Date.now() - retentionMs)) }
    : {}),
});

const app = createApp({
  logger,
  corsOrigins: env.CORS_ORIGIN,
  pingDatabase: async () => {
    await database.db.execute(sql`select 1`);
  },
  getGraphBounds: () => getGraphBounds(database.db),
  graphStore,
  routeRepository,
  resultCache: new ResultCache<CachedSearch>({
    ttlMs: env.ROUTE_CACHE_TTL_SECONDS * 1000,
    maxEntries: 50,
    maxWeight: RESULT_CACHE_MAX_WEIGHT,
    weigh: weighSearch,
  }),
  adminRepository: createAdminRepository(database.db),
  rateLimits: env.RATE_LIMIT_ENABLED ? DEFAULT_RATE_LIMITS : false,
  trustProxy: env.TRUST_PROXY,
  proxySecret: env.PROXY_SECRET,
  dfsMaxExpansions: env.DFS_MAX_EXPANSIONS,
  trafficService,
  incidentService,
  savedRoutes: createSavedRouteRepository(database.db),
  geocoder: env.GEOCODER_ENABLED
    ? createNominatimGeocoder({ url: env.GEOCODER_URL, userAgent: env.GEOCODER_USER_AGENT })
    : undefined,
  auth: {
    users: createUserRepository(database.db),
    tokens: createTokenService(env.JWT_SECRET),
    cookieSecure: env.COOKIE_SECURE,
  },
});

const port = env.PORT ?? env.API_PORT;
const server = app.listen(port, (error) => {
  if (error) {
    logger.fatal({ err: error }, 'Could not start the API');
    process.exit(1);
  }
  logger.info(`API listening on http://localhost:${port}/api/v1 (traces: ${traceExporter})`);
  // Warm the caches now; if this fails, the next job run or request tries again.
  void runTrafficJob();
});

// Node closes idle connections after 5 seconds. A proxy in front (the web app, the
// host's load balancer) keeps them longer, and a request sent just as the API closes one
// fails with ECONNRESET. Outlasting the proxies' timeouts avoids that.
server.keepAliveTimeout = 65_000;
server.headersTimeout = 66_000;

const trafficSchedule = cron.schedule(`*/${env.TRAFFIC_TICK_MINUTES} * * * *`, runTrafficJob, {
  noOverlap: true,
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    logger.info(`${signal} received, shutting down`);
    void trafficSchedule.stop();
    server.close(() => {
      void trafficService
        .flush()
        .then(() => database.close())
        // Send any spans still waiting before leaving.
        .then(stopTracing)
        .then(() => process.exit(0));
    });
    // Do not hang forever on open connections.
    setTimeout(() => process.exit(1), 10_000).unref();
  });
}
