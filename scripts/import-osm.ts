/**
 * Imports the drivable road network inside OSM_BBOX into Postgres.
 *
 *   npm run import:osm                 use the cached Overpass response if it matches
 *   npm run import:osm -- --refresh    download again
 *   npm run import:osm -- --force      allow deleting incidents and query history
 */
import { parseArgs } from 'node:util';
import { databaseEnvSchema, loadEnv, REPO_ROOT } from '@trf/api/config';
import { createDatabase } from '@trf/api/db';
import { z } from 'zod';
import { bboxSchema, DEFAULT_BBOX } from './lib/bbox';
import { buildRoadGraph } from './lib/osm-graph';
import { buildQuery, loadRoadData } from './lib/overpass';
import { saveRoadGraph } from './lib/save-graph';

const importEnvSchema = databaseEnvSchema.extend({
  OSM_BBOX: bboxSchema.prefault(DEFAULT_BBOX),
  OVERPASS_URL: z.url({ protocol: /^https?$/ }).default('https://overpass-api.de/api/interpreter'),
});

const { values: flags } = parseArgs({
  options: {
    refresh: { type: 'boolean', default: false },
    force: { type: 'boolean', default: false },
  },
});

const log = (line: string) => {
  console.log(line);
};

async function main(): Promise<void> {
  const env = loadEnv(importEnvSchema);
  const bbox = env.OSM_BBOX;
  log(
    `Bounding box: south ${bbox.south}, west ${bbox.west}, north ${bbox.north}, east ${bbox.east}`,
  );

  const elements = await loadRoadData({
    url: env.OVERPASS_URL,
    query: buildQuery(bbox),
    cachePath: `${REPO_ROOT}data/karachi.osm.json`,
    refresh: flags.refresh,
    log,
  });

  const graph = buildRoadGraph(elements, bbox);
  const { stats } = graph;
  log(
    [
      `Drivable ways: ${stats.drivableWays}`,
      `Road segments: ${stats.segments}`,
      `  removed as disconnected: ${stats.segmentsOutsideLargestComponent}`,
      `Shape points merged into geometry: ${stats.shapePointsMerged}`,
      `Loop roads dropped: ${stats.loopsDropped}`,
      `Graph: ${graph.nodes.length} nodes, ${graph.edges.length} directed edges`,
    ].join('\n'),
  );
  if (graph.edges.length === 0) throw new Error('The graph is empty; nothing was imported.');

  const database = createDatabase(env.DATABASE_URL);
  try {
    log('Writing to the database...');
    await saveRoadGraph(database.db, graph, flags.force);
    log('Import complete.');
  } finally {
    await database.close();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
