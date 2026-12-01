/**
 * Checks with EXPLAIN ANALYZE that the application's lookups use indexes.
 *
 *   npm run perf:explain
 *
 * Small tables make Postgres ignore indexes, so this builds a throwaway database
 * (`traffic_explain`) filled with realistic row counts, and drops it afterwards.
 * Writes docs/performance/explain.md.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { databaseEnvSchema, loadEnv, REPO_ROOT } from '@trf/api/config';
import { createDatabase } from '@trf/api/db';
import { migrate } from 'drizzle-orm/node-postgres/migrator';

const DATABASE = 'traffic_explain';

const SYNTHETIC_DATA = `
  insert into users (email, password_hash)
    select 'user' || i || '@example.com', 'x' from generate_series(1, 5000) i;
  insert into nodes (osm_id, lat, lng)
    select i, 24.78 + random() * 0.19, 66.97 + random() * 0.18 from generate_series(1, 68000) i;
  insert into edges (from_node, to_node, length_m, road_type, speed_limit_kmh, one_way, geometry)
    select 1 + (i % 68000), 1 + ((i * 7) % 68000), 50, 'residential', 25, false, '[]'
    from generate_series(1, 190000) i;
  insert into route_queries (user_id, start_node, end_node, algorithm, mode, departure_time, created_at)
    select 1 + (i % 5000), 1 + (i % 68000), 1 + ((i * 3) % 68000), 'astar', 'fastest', now(),
           now() - (i || ' seconds')::interval
    from generate_series(1, 200000) i;
  insert into algorithm_runs (query_id, algorithm, found, stop_reason, nodes_expanded, max_frontier,
                              runtime_ms, path, path_edge_ids, explored_order)
    select id, 'astar', true, 'goal', 10, 3, 1, '[]', '[]', '[]' from route_queries;
  insert into saved_routes (user_id, name, start_lat, start_lng, end_lat, end_lng,
                            preferred_algorithm, mode)
    select 1 + (i % 5000), 'r', 24.8, 67, 24.9, 67.1, 'astar', 'fastest'
    from generate_series(1, 50000) i;
  -- Mostly old, inactive incidents with a few current ones, as in real use.
  insert into incidents (edge_id, type, starts_at, ends_at, active)
    select 1 + (i % 190000), 'closure', now() - interval '2 days',
           case when i % 500 = 0 then now() + interval '1 day' else now() - interval '1 day' end,
           i % 500 = 0
    from generate_series(1, 50000) i;
  analyze;
`;

const QUERIES: { name: string; usedBy: string; sql: string }[] = [
  {
    name: 'Login by email',
    usedBy: 'POST /auth/login',
    sql: `select * from users where email = 'user42@example.com'`,
  },
  {
    name: 'History page',
    usedBy: 'GET /history',
    sql: `select * from route_queries where user_id = 42 order by created_at desc, id desc limit 20`,
  },
  {
    name: 'Runs of a history page',
    usedBy: 'GET /history, /route/:id/trace',
    sql: `select query_id, algorithm from algorithm_runs where query_id in (41, 5041, 10041, 15041)`,
  },
  {
    name: "A user's saved routes",
    usedBy: 'GET /saved-routes',
    sql: `select * from saved_routes where user_id = 42 order by id desc`,
  },
  {
    name: 'Current incidents',
    usedBy: 'incident cache refresh',
    sql: `select * from incidents where active = true and ends_at > now() order by id`,
  },
  {
    name: 'Active incidents on one edge',
    usedBy: 'index listed in PLAN.md',
    sql: `select * from incidents where active = true and edge_id = 1001`,
  },
  {
    name: 'Edges leaving a node',
    usedBy: 'index listed in PLAN.md (routing uses memory)',
    sql: `select * from edges where from_node = 4242`,
  },
  {
    name: 'Edges entering a node',
    usedBy: 'index listed in PLAN.md (routing uses memory)',
    sql: `select * from edges where to_node = 4242`,
  },
  {
    name: 'Nodes in a small area',
    usedBy: 'index listed in PLAN.md (snapping uses a memory grid)',
    sql: `select * from nodes where lat between 24.860 and 24.861 and lng between 67.010 and 67.012`,
  },
];

const baseUrl = loadEnv(databaseEnvSchema).DATABASE_URL;
const testUrl = new URL(baseUrl);
testUrl.pathname = `/${DATABASE}`;

const admin = createDatabase(baseUrl);
await admin.pool.query(`drop database if exists ${DATABASE}`);
await admin.pool.query(`create database ${DATABASE}`);

const rows: string[] = [];
const plans: string[] = [];
let unindexed = 0;
try {
  const handle = createDatabase(testUrl.toString());
  try {
    await migrate(handle.db, { migrationsFolder: `${REPO_ROOT}apps/api/drizzle` });
    console.log('Generating rows...');
    await handle.pool.query(SYNTHETIC_DATA);
    for (const query of QUERIES) {
      const result = await handle.pool.query<{ 'QUERY PLAN': string }>(
        `explain (analyze, costs off, timing on, summary on) ${query.sql}`,
      );
      const lines = result.rows.map((row) => row['QUERY PLAN']);
      const text = lines.join('\n');
      const indexes = [
        ...new Set(
          [
            ...text.matchAll(
              /(?:Index(?: Only)? Scan(?: Backward)? using|Bitmap Index Scan on) (\w+)/g,
            ),
          ].map((match) => match[1] ?? ''),
        ),
      ];
      const time = /Execution Time: ([\d.]+) ms/.exec(text)?.[1] ?? '?';
      if (indexes.length === 0) unindexed++;
      rows.push(
        `| ${query.name} | ${query.usedBy} | ${indexes.map((i) => `\`${i}\``).join(', ') || '**none (sequential scan)**'} | ${time} ms |`,
      );
      plans.push(`### ${query.name}\n\n\`\`\`sql\n${query.sql}\n\`\`\`\n\n\`\`\`\n${text}\n\`\`\``);
      console.log(`${indexes.join(', ') || 'SEQUENTIAL SCAN'}  <- ${query.name} (${time} ms)`);
    }
  } finally {
    await handle.close();
  }
} finally {
  await admin.pool.query(`drop database if exists ${DATABASE}`);
  await admin.close();
}

await mkdir(`${REPO_ROOT}docs/performance`, { recursive: true });
await writeFile(
  `${REPO_ROOT}docs/performance/explain.md`,
  `# Index check (EXPLAIN ANALYZE)

Generated by \`npm run perf:explain\` on ${new Date().toISOString().slice(0, 10)}, against a
throwaway database with 68,000 nodes, 190,000 edges, 200,000 queries and runs, 50,000 saved
routes and 50,000 incidents (100 of them current). Times depend on the machine.

| Query | Used by | Index chosen | Time |
|---|---|---|---|
${rows.join('\n')}

Loading the road graph at startup reads every node and edge, so a sequential scan is correct
there. The admin statistics aggregate whole tables and also scan them.

## Plans

${plans.join('\n\n')}
`,
);
if (unindexed > 0) {
  console.error(`${unindexed} query(ies) used no index.`);
  process.exitCode = 1;
}
