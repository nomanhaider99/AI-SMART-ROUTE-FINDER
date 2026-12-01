import { randomUUID } from 'node:crypto';
import type { HealthResponse } from '@trf/shared';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { type Express, Router } from 'express';
import helmet from 'helmet';
import type { Logger } from 'pino';
import { pinoHttp } from 'pino-http';
import type { GraphStore } from './graph/graph-store';
import { errorHandler, notFoundHandler } from './http/errors';
import { requireAllowedOrigin } from './http/origin-check';
import { createRateLimiters, type RateLimitSettings } from './http/rate-limit';
import { httpTracing } from './observability/http-tracing';
import { createAdminRouter, type AdminDependencies } from './routes/admin-routes';
import { createAuthRouter } from './routes/auth-routes';
import { createGraphRouter, type GraphRouteDependencies } from './routes/graph-routes';
import { createIncidentRouter, type IncidentDependencies } from './routes/incident-routes';
import { createRouteRouter, type RouteDependencies } from './routes/route-routes';
import { createSearchRouter, type SearchDependencies } from './routes/search-routes';
import { createTrafficRouter, type TrafficDependencies } from './routes/traffic-routes';
import {
  createHistoryRouter,
  createSavedRouteRouter,
  type UserDataDependencies,
} from './routes/user-data-routes';

/** What the HTTP layer needs from the outside world; tests substitute fakes. */
export interface AppDependencies
  extends
    GraphRouteDependencies,
    RouteDependencies,
    IncidentDependencies,
    TrafficDependencies,
    SearchDependencies,
    UserDataDependencies,
    AdminDependencies {
  logger: Logger;
  corsOrigins: string[];
  pingDatabase: () => Promise<void>;
  graphStore: Pick<GraphStore, 'get' | 'peek'>;
  /** False turns rate limiting off. */
  rateLimits: RateLimitSettings | false;
  /** How many proxies in front of the API may be trusted for the client address. */
  trustProxy: number;
  /** Lets the web server name its visitor; see client-address.ts. */
  proxySecret?: string | undefined;
}

const REQUEST_ID_PATTERN = /^[\w-]{1,64}$/;

export function createApp(deps: AppDependencies): Express {
  const app = express();
  app.set('trust proxy', deps.trustProxy);
  const tracing = httpTracing();
  const limits = createRateLimiters(deps.rateLimits, deps.proxySecret);

  app.use(tracing.begin);
  app.use(
    pinoHttp({
      logger: deps.logger,
      // Links every log line of a request to its trace.
      customProps: (_req, res) => ({
        trace_id: (res as unknown as { locals?: { traceId?: string } }).locals?.traceId,
      }),
      genReqId: (req, res) => {
        const incoming = req.headers['x-request-id'];
        const id =
          typeof incoming === 'string' && REQUEST_ID_PATTERN.test(incoming)
            ? incoming
            : randomUUID();
        res.setHeader('x-request-id', id);
        return id;
      },
    }),
  );
  app.use(helmet());
  app.use(cors({ origin: deps.corsOrigins, credentials: true }));
  app.use(requireAllowedOrigin(deps.corsOrigins));
  // Every request body this API accepts is tiny.
  app.use(express.json({ limit: '10kb' }));
  app.use(cookieParser());
  app.use(tracing.activate);

  const api = Router();

  // Registered before the rate limiter: platform health checks must never be refused.
  api.get('/health', async (req, res) => {
    let db: HealthResponse['db'] = 'up';
    try {
      await deps.pingDatabase();
    } catch (error) {
      req.log.error({ err: error }, 'Database health check failed');
      db = 'down';
    }
    const snapshot = deps.graphStore.peek();
    // Start loading if nothing has; a later check will see the result.
    if (!snapshot) void deps.graphStore.get().catch(() => undefined);
    const healthy = db === 'up' && snapshot !== undefined;
    const response: HealthResponse = {
      status: healthy ? 'ok' : 'degraded',
      db,
      graph: {
        loaded: snapshot !== undefined,
        nodeCount: snapshot?.graph.nodeCount ?? 0,
        edgeCount: snapshot?.graph.edgeCount ?? 0,
      },
      uptimeSeconds: Math.round(process.uptime()),
    };
    res.status(healthy ? 200 : 503).json(response);
  });

  api.use(limits.general);
  const mount = (path: string, router: Router) => {
    api.use(path, tracing.rememberMount, router);
  };
  mount('/graph', createGraphRouter(deps));
  mount('/route', createRouteRouter(deps, limits));
  mount('/auth', createAuthRouter(deps.auth, limits));
  mount('/incidents', createIncidentRouter(deps, limits));
  mount('/traffic', createTrafficRouter(deps));
  mount('/search', createSearchRouter(deps, limits));
  mount('/saved-routes', createSavedRouteRouter(deps));
  mount('/history', createHistoryRouter(deps));
  mount('/admin', createAdminRouter(deps));

  app.use('/api/v1', api);
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
