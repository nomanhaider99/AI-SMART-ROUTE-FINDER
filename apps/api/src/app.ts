import { randomUUID } from 'node:crypto';
import type { HealthResponse } from '@trf/shared';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { type Express, Router } from 'express';
import helmet from 'helmet';
import type { Logger } from 'pino';
import { pinoHttp } from 'pino-http';
import { errorHandler, notFoundHandler } from './http/errors';
import { createAuthRouter } from './routes/auth-routes';
import { createIncidentRouter, type IncidentDependencies } from './routes/incident-routes';
import { createSearchRouter, type SearchDependencies } from './routes/search-routes';
import {
  createHistoryRouter,
  createSavedRouteRouter,
  type UserDataDependencies,
} from './routes/user-data-routes';
import { createTrafficRouter, type TrafficDependencies } from './routes/traffic-routes';
import { createGraphRouter, type GraphRouteDependencies } from './routes/graph-routes';
import { createRouteRouter, type RouteDependencies } from './routes/route-routes';

/** What the HTTP layer needs from the outside world; tests substitute fakes. */
export interface AppDependencies
  extends
    GraphRouteDependencies,
    RouteDependencies,
    IncidentDependencies,
    TrafficDependencies,
    SearchDependencies,
    UserDataDependencies {
  logger: Logger;
  corsOrigins: string[];
  pingDatabase: () => Promise<void>;
}

const REQUEST_ID_PATTERN = /^[\w-]{1,64}$/;

export function createApp(deps: AppDependencies): Express {
  const app = express();

  app.use(
    pinoHttp({
      logger: deps.logger,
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
  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());

  const api = Router();

  api.get('/health', async (req, res) => {
    let db: HealthResponse['db'] = 'up';
    try {
      await deps.pingDatabase();
    } catch (error) {
      req.log.error({ err: error }, 'Database health check failed');
      db = 'down';
    }
    const response: HealthResponse = {
      status: db === 'up' ? 'ok' : 'degraded',
      db,
      uptimeSeconds: Math.round(process.uptime()),
    };
    res.status(db === 'up' ? 200 : 503).json(response);
  });

  api.use('/graph', createGraphRouter(deps));
  api.use('/route', createRouteRouter(deps));
  api.use('/auth', createAuthRouter(deps.auth));
  api.use('/incidents', createIncidentRouter(deps));
  api.use('/traffic', createTrafficRouter(deps));
  api.use('/search', createSearchRouter(deps));
  api.use('/saved-routes', createSavedRouteRouter(deps));
  api.use('/history', createHistoryRouter(deps));

  app.use('/api/v1', api);
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
