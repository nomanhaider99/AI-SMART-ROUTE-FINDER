import { sql } from 'drizzle-orm';
import { pino } from 'pino';
import { createApp } from './app';
import { apiEnvSchema } from './config/api-env';
import { loadEnv } from './config/load-env';
import { createDatabase } from './db/client';
import { getGraphBounds, loadGraphData } from './graph/graph-repository';
import { GraphStore } from './graph/graph-store';
import { createRouteRepository } from './routing/route-repository';

const env = loadEnv(apiEnvSchema);

const logger = pino({
  level: env.LOG_LEVEL,
  redact: ['req.headers.authorization', 'req.headers.cookie', 'res.headers["set-cookie"]'],
  ...(env.NODE_ENV === 'development' ? { transport: { target: 'pino-pretty' } } : {}),
});

const database = createDatabase(env.DATABASE_URL, (error) => {
  // pg attaches the whole client (user, host, cancel key) to this error; log only the message.
  logger.error({ reason: error.message }, 'Idle database connection failed');
});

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

const app = createApp({
  logger,
  corsOrigins: env.CORS_ORIGIN,
  pingDatabase: async () => {
    await database.db.execute(sql`select 1`);
  },
  getGraphBounds: () => getGraphBounds(database.db),
  graphStore,
  routeRepository: createRouteRepository(database.db),
  dfsMaxExpansions: env.DFS_MAX_EXPANSIONS,
});

const port = env.PORT ?? env.API_PORT;
const server = app.listen(port, (error) => {
  if (error) {
    logger.fatal({ err: error }, 'Could not start the API');
    process.exit(1);
  }
  logger.info(`API listening on http://localhost:${port}/api/v1`);
  // Warm the cache now; if this fails, the first routing request tries again.
  graphStore.get().catch((error: unknown) => {
    logger.warn({ reason: error instanceof Error ? error.message : error }, 'Graph not ready');
  });
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    logger.info(`${signal} received, shutting down`);
    server.close(() => {
      void database.close().then(() => process.exit(0));
    });
    // Do not hang forever on open connections.
    setTimeout(() => process.exit(1), 10_000).unref();
  });
}
