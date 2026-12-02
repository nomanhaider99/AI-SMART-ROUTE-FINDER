/**
 * A short load test of a running API with autocannon.
 *
 *   npm run perf:load -- [--url http://localhost:4000] [--seconds 10] [--out file.md]
 *
 * The API must run with RATE_LIMIT_ENABLED=false (never in production). Route
 * requests are saved to its database, thousands of them, so point it at a copy.
 * docs/PERFORMANCE.md shows how.
 */
import { writeFile } from 'node:fs/promises';
import { cpus } from 'node:os';
import { parseArgs } from 'node:util';
import autocannon from 'autocannon';

const { values } = parseArgs({
  options: {
    url: { type: 'string', default: 'http://localhost:4000' },
    seconds: { type: 'string', default: '10' },
    out: { type: 'string' },
  },
});
const base = `${values.url}/api/v1`;
const duration = Number(values.seconds);

/** Deterministic pseudo-random points inside central Karachi. */
let state = 4242;
const random = () => (state = (state * 48_271) % 2_147_483_647) / 2_147_483_647;
const point = () => ({ lat: 24.82 + random() * 0.1, lng: 67.01 + random() * 0.08 });

const FIXED = { start: { lat: 24.8138, lng: 67.03 }, end: { lat: 24.918, lng: 67.0971 } };
const post = (path: string, body: () => object): autocannon.Request => ({
  method: 'POST',
  path: `/api/v1${path}`,
  headers: { 'content-type': 'application/json' },
  setupRequest: (request) => ({ ...request, body: JSON.stringify(body()) }),
});

interface Scenario {
  name: string;
  connections: number;
  request: autocannon.Request;
}

const get = (path: string): autocannon.Request => ({ method: 'GET', path: `/api/v1${path}` });

const SCENARIOS: Scenario[] = [
  { name: 'GET /health', connections: 20, request: get('/health') },
  {
    name: 'GET /graph/nearest',
    connections: 20,
    request: get('/graph/nearest?lat=24.8607&lng=67.0011'),
  },
  {
    name: 'GET /traffic (central box)',
    connections: 10,
    request: get('/traffic?bbox=67.00,24.84,67.05,24.88'),
  },
  {
    name: 'POST /route A*, same trip (cached)',
    connections: 10,
    request: post('/route', () => ({ ...FIXED, algorithm: 'astar' })),
  },
  {
    name: 'POST /route A*, random trips',
    connections: 10,
    request: post('/route', () => ({ start: point(), end: point(), algorithm: 'astar' })),
  },
  {
    name: 'POST /route/compare, same trip (cached)',
    connections: 5,
    request: post('/route/compare', () => FIXED),
  },
  {
    name: 'POST /route/compare, random trips',
    connections: 5,
    request: post('/route/compare', () => ({ start: point(), end: point() })),
  },
];

async function check(): Promise<void> {
  const health = await fetch(`${base}/health`).catch(() => undefined);
  if (health?.status !== 200) throw new Error(`The API at ${values.url} is not healthy.`);
  // The general limit is 300 a minute; a limited API refuses well before 400.
  for (let i = 0; i < 400; i++) {
    const response = await fetch(`${base}/graph/bounds`);
    if (response.status === 429) {
      throw new Error('The API is rate limiting. Start it with RATE_LIMIT_ENABLED=false.');
    }
  }
}

/** How long a trivial request waits while searches keep the main thread busy. */
async function probeDuring(work: Promise<unknown>): Promise<number> {
  // An object, because a callback changes it while the loop is waiting.
  const state = { finished: false };
  void Promise.resolve(work).finally(() => {
    state.finished = true;
  });
  let worst = 0;
  while (!state.finished) {
    const started = performance.now();
    await fetch(`${base}/graph/nearest?lat=24.86&lng=67.01`);
    worst = Math.max(worst, performance.now() - started);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return worst;
}

await check();
const rows: string[] = [];
let probe = 0;
for (const scenario of SCENARIOS) {
  const run = autocannon({
    url: values.url,
    connections: scenario.connections,
    duration,
    timeout: 60,
    requests: [scenario.request],
  });
  if (scenario.name === 'POST /route/compare, random trips') probe = await probeDuring(run);
  const result = await run;
  const failures = result.errors + result.timeouts + result.non2xx;
  rows.push(
    `| ${scenario.name} | ${scenario.connections} | ${result.requests.average.toFixed(1)} | ${result.latency.p50} | ${result.latency.p97_5} | ${result.latency.max} | ${result['2xx']} | ${failures} |`,
  );
  console.log(rows.at(-1));
}

const table = `Run on ${new Date().toISOString().slice(0, 10)}: ${cpus().length} logical CPUs (${cpus()[0]?.model.trim() ?? 'unknown'}), Node ${process.version}, API and database on the same machine, ${duration} s per scenario.

| Scenario | Connections | Requests/s | p50 ms | p97.5 ms | Max ms | Successful | Failed |
|---|---|---|---|---|---|---|---|
${rows.join('\n')}

While random comparisons ran, a \`/graph/nearest\` request (normally a few milliseconds) waited up
to **${Math.round(probe)} ms**.`;
console.log(`\n${table}`);
if (values.out) await writeFile(values.out, `${table}\n`);
