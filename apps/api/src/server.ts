import cron from 'node-cron';
import { createRuntime } from './runtime';

const { env, logger, app, database, trafficService, runTrafficJob, traceExporter, stopTracing } =
  createRuntime();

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
