/**
 * Entry point when the API runs as a Vercel function instead of a long-running server.
 *
 * There is no listening socket and no scheduler here: Vercel starts an instance on
 * demand and calls the exported app for each request. State that the long-running
 * server keeps in memory (road graph, result cache, rate-limit counters) now lives per
 * instance, so it is rebuilt after a cold start and not shared between instances.
 * Live traffic is recomputed from the clock when it is stale, so it needs no scheduler.
 */
import { createRuntime } from './runtime';

const { app, runTrafficJob } = createRuntime();

// Best effort: load the graph and clear old traces now rather than on the first request.
void runTrafficJob();

export default app;
