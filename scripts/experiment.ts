/**
 * The report's experiment: every algorithm on 20 sample queries.
 *
 *   npm run experiment
 *
 * Uses the imported road graph. Queries, traffic and tie-breaking are all
 * deterministic, so costs and node counts repeat exactly on the same graph; only
 * runtimes vary. Writes docs/experiments/results.{md,json} and fills the marked
 * part of docs/REPORT.md. Needs no running API; incidents are not applied.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { cpus } from 'node:os';
import { databaseEnvSchema, loadEnv, REPO_ROOT } from '@trf/api/config';
import { createDatabase } from '@trf/api/db';
import { haversineM, SEARCH_ALGORITHMS, travelTimeS, type SearchResult } from '@trf/routing-core';
import { ALGORITHMS, type Algorithm, type RoadType, type RouteMode } from '@trf/shared';
import { loadGraphData } from '../apps/api/src/graph/graph-repository';
import { buildSnapshot } from '../apps/api/src/graph/graph-store';
import { conditionLookup } from '../apps/api/src/routing/live-conditions';
import { createSimulatedTrafficProvider } from '../apps/api/src/traffic/simulated-provider';
import { buildTrafficProfiles } from './lib/traffic-profiles';

const QUERY_COUNT = 20;
const QUERY_SEED = 2026;
const TRAFFIC_SEED = 1;
const MIN_KM = 3;
const MAX_KM = 15;
const REPEATS = 5;
const DFS_CAP = 100_000;
const NAMES: Record<Algorithm, string> = {
  bfs: 'BFS',
  dfs: 'DFS',
  ucs: 'UCS',
  greedy: 'Greedy',
  astar: 'A*',
};

interface Setting {
  key: string;
  title: string;
  mode: RouteMode;
  departure: string;
}

const SETTINGS: Setting[] = [
  {
    key: 'rush',
    title: 'Fastest route at 08:30',
    mode: 'fastest',
    departure: '2026-12-02T08:30:00+05:00',
  },
  {
    key: 'night',
    title: 'Fastest route at 03:00',
    mode: 'fastest',
    departure: '2026-12-02T03:00:00+05:00',
  },
  {
    key: 'shortest',
    title: 'Shortest route (distance)',
    mode: 'shortest',
    departure: '2026-12-02T08:30:00+05:00',
  },
];

interface Run {
  found: boolean;
  cost: number;
  travelS: number;
  km: number;
  nodes: number;
  maxFrontier: number;
  edges: number;
  runtimeMs: number;
  path: string;
}

const handle = createDatabase(loadEnv(databaseEnvSchema).DATABASE_URL);
const data = await loadGraphData(handle.db);
await handle.close();
if (data.nodes.length === 0) throw new Error('No road graph. Run npm run import:osm first.');
// Database order is not guaranteed; sorting keeps the sampled queries repeatable.
data.nodes.sort((a, b) => a.id - b.id);
const snapshot = buildSnapshot(data);

const profiles = new Map<RoadType, number[]>();
for (const { roadType, hourOfDay, multiplier } of buildTrafficProfiles()) {
  const hours = profiles.get(roadType) ?? new Array<number>(24).fill(1);
  hours[hourOfDay] = multiplier;
  profiles.set(roadType, hours);
}
const traffic = createSimulatedTrafficProvider({
  loadProfiles: () => Promise.resolve(profiles),
  seed: TRAFFIC_SEED,
});

let state = QUERY_SEED;
const random = () => (state = (state * 48_271) % 2_147_483_647) / 2_147_483_647;
const pick = () => {
  const node = data.nodes[Math.floor(random() * data.nodes.length)];
  if (!node) throw new Error('empty graph');
  return node;
};
const queries: {
  id: number;
  from: ReturnType<typeof pick>;
  to: ReturnType<typeof pick>;
  km: number;
}[] = [];
while (queries.length < QUERY_COUNT) {
  const from = pick();
  const to = pick();
  const km = haversineM(from, to) / 1000;
  if (km >= MIN_KM && km <= MAX_KM) queries.push({ id: queries.length + 1, from, to, km });
}

const median = (values: number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? (sorted[middle] ?? 0)
    : ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2;
};
const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;

const results: Record<string, Record<Algorithm, Run>[]> = {};
for (const setting of SETTINGS) {
  const congestion = await traffic.getCongestion(
    new Date(setting.departure),
    snapshot.trafficRoads,
  );
  const conditions = conditionLookup({ source: 'forecast', congestion }, new Map());
  const solve = (algorithm: Algorithm, from: number, to: number): SearchResult =>
    SEARCH_ALGORITHMS[algorithm](snapshot.graph, from, to, {
      mode: setting.mode,
      conditions,
      clock: () => performance.now(),
      ...(algorithm === 'dfs' ? { maxExpansions: DFS_CAP } : {}),
    });
  // One unmeasured pass, so the JavaScript engine has compiled the code.
  for (const algorithm of ALGORITHMS) {
    const first = queries[0];
    if (first) solve(algorithm, first.from.id, first.to.id);
  }

  results[setting.key] = queries.map((query) => {
    const row = {} as Record<Algorithm, Run>;
    for (const algorithm of ALGORITHMS) {
      const timings: number[] = [];
      let search = solve(algorithm, query.from.id, query.to.id);
      timings.push(search.runtimeMs);
      for (let i = 1; i < REPEATS; i++) {
        search = solve(algorithm, query.from.id, query.to.id);
        timings.push(search.runtimeMs);
      }
      row[algorithm] = {
        found: search.found,
        cost: search.cost,
        travelS: search.pathEdgeIds.reduce((total, id) => {
          const edge = snapshot.graph.edge(id);
          return total + (edge ? travelTimeS(edge, conditions(edge)) : 0);
        }, 0),
        km: search.distanceM / 1000,
        nodes: search.nodesExpanded,
        maxFrontier: search.maxFrontier,
        edges: search.pathEdgeIds.length,
        runtimeMs: median(timings),
        path: search.pathEdgeIds.join(','),
      };
    }
    if (!Object.values(row).every((run) => run.found)) {
      throw new Error(`Query ${query.id} (${setting.key}) was not solved by every algorithm.`);
    }
    if (Math.abs(row.astar.cost - row.ucs.cost) > 1e-9 * row.ucs.cost) {
      throw new Error(`A* and UCS disagree on query ${query.id} (${setting.key}).`);
    }
    return row;
  });
  console.log(`${setting.title}: done`);
}

const whole = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const costText = (cost: number, mode: RouteMode) =>
  mode === 'fastest' ? (cost / 60).toFixed(1) : (cost / 1000).toFixed(2);
const header = `| Query | ${ALGORITHMS.map((a) => NAMES[a]).join(' | ')} |\n|---|${ALGORITHMS.map(() => '---:').join('|')}|`;

function table(key: string, cell: (run: Run, row: Record<Algorithm, Run>) => string): string {
  const rows = results[key] ?? [];
  return `${header}\n${rows
    .map((row, i) => `| ${i + 1} | ${ALGORITHMS.map((a) => cell(row[a], row)).join(' | ')} |`)
    .join('\n')}`;
}

function summary(setting: Setting): string {
  const rows = results[setting.key] ?? [];
  const lines = ALGORITHMS.map((a) => {
    const ratios = rows.map((row) => row[a].cost / row.ucs.cost);
    const optimal = ratios.filter((ratio) => ratio <= 1 + 1e-9).length;
    return `| ${NAMES[a]} | ${optimal} / ${rows.length} | ${median(ratios).toFixed(2)} | ${Math.max(...ratios).toFixed(2)} | ${whole.format(mean(rows.map((r) => r[a].nodes)))} | ${whole.format(mean(rows.map((r) => r[a].maxFrontier)))} | ${mean(rows.map((r) => r[a].runtimeMs)).toFixed(1)} |`;
  });
  const total = (a: Algorithm) => rows.reduce((sum, row) => sum + row[a].nodes, 0);
  return `#### ${setting.title}

| Algorithm | Optimal | Median cost / optimal | Worst cost / optimal | Mean nodes expanded | Mean largest frontier | Mean runtime (ms) |
|---|---:|---:|---:|---:|---:|---:|
${lines.join('\n')}

In total A* expanded ${whole.format(total('astar'))} nodes and UCS ${whole.format(total('ucs'))}: A* needed ${Math.round((100 * total('astar')) / total('ucs'))}% as many.`;
}

const differs = (results.rush ?? []).filter(
  (row, i) => row.astar.path !== results.night?.[i]?.astar.path,
).length;
const slowdown = median(
  (results.rush ?? []).map(
    (row, i) => row.astar.travelS / (results.night?.[i]?.astar.travelS ?? 1),
  ),
);

const report = `_Generated by \`npm run experiment\` on ${new Date().toISOString().slice(0, 10)}. Graph: ${whole.format(snapshot.graph.nodeCount)} nodes, ${whole.format(snapshot.graph.edgeCount)} directed edges. Machine: ${cpus()[0]?.model.trim() ?? 'unknown'}, Node ${process.version}. Each runtime is the median of ${REPEATS} runs. Query seed ${QUERY_SEED}, traffic seed ${TRAFFIC_SEED}, DFS limit ${whole.format(DFS_CAP)} expansions, no incidents._

#### The queries

Random pairs of intersections ${MIN_KM} to ${MAX_KM} km apart in a straight line.

| Query | Start (lat, lng) | Destination (lat, lng) | Straight line (km) |
|---|---|---|---:|
${queries.map((q) => `| ${q.id} | ${q.from.lat.toFixed(4)}, ${q.from.lng.toFixed(4)} | ${q.to.lat.toFixed(4)}, ${q.to.lng.toFixed(4)} | ${q.km.toFixed(1)} |`).join('\n')}

${SETTINGS.map(summary).join('\n\n')}

#### Effect of rush hour

For ${differs} of ${QUERY_COUNT} queries the best route at 08:30 differs from the best route at 03:00.
The best route takes a median of ${slowdown.toFixed(2)} times as long at 08:30.

#### Per query: fastest route at 08:30, travel time in minutes

${table('rush', (run, row) => (run.cost <= row.ucs.cost * (1 + 1e-9) ? `**${costText(run.cost, 'fastest')}**` : costText(run.cost, 'fastest')))}

Bold marks an optimal result.

#### Per query: fastest route at 08:30, nodes expanded

${table('rush', (run) => whole.format(run.nodes))}

#### Per query: fastest route at 08:30, runtime in milliseconds

${table('rush', (run) => run.runtimeMs.toFixed(1))}

#### Per query: shortest route, length in kilometres

${table('shortest', (run, row) => (run.cost <= row.ucs.cost * (1 + 1e-9) ? `**${costText(run.cost, 'shortest')}**` : costText(run.cost, 'shortest')))}

#### Per query: shortest route, nodes expanded

${table('shortest', (run) => whole.format(run.nodes))}`;

await mkdir(`${REPO_ROOT}docs/experiments`, { recursive: true });
await writeFile(`${REPO_ROOT}docs/experiments/results.md`, `# Experiment results\n\n${report}\n`);
await writeFile(
  `${REPO_ROOT}docs/experiments/results.json`,
  `${JSON.stringify(
    {
      queries,
      settings: SETTINGS,
      results: Object.fromEntries(
        Object.entries(results).map(([key, rows]) => [
          key,
          rows.map((row) =>
            Object.fromEntries(
              ALGORITHMS.map((a) => {
                const { path: _path, ...run } = row[a];
                return [a, run];
              }),
            ),
          ),
        ]),
      ),
    },
    null,
    1,
  )}\n`,
);

const reportPath = `${REPO_ROOT}docs/REPORT.md`;
const existing = await readFile(reportPath, 'utf8').catch(() => undefined);
if (existing) {
  const start = '<!-- experiment:start -->';
  const end = '<!-- experiment:end -->';
  const a = existing.indexOf(start);
  const b = existing.indexOf(end);
  if (a < 0 || b < a) throw new Error('docs/REPORT.md lost its experiment markers.');
  await writeFile(
    reportPath,
    `${existing.slice(0, a + start.length)}\n\n${report}\n\n${existing.slice(b)}`,
  );
  console.log('Updated docs/REPORT.md');
}
console.log('Wrote docs/experiments/results.md');
