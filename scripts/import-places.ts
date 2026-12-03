/**
 * Imports named places (neighbourhoods, chowks, landmarks...) for search.
 * Independent of the road import: it does not touch the road graph.
 *
 *   npm run import:places              use the cached Overpass response if it matches
 *   npm run import:places -- --refresh download again
 *
 * Restart the API afterwards: it keeps the places in memory.
 */
import { parseArgs } from 'node:util';
import { databaseEnvSchema, loadEnv, REPO_ROOT } from '@trf/api/config';
import { createDatabase } from '@trf/api/db';
import { z } from 'zod';
import { bboxSchema } from './lib/bbox';
import { buildPlaces, buildPlacesQuery, DEFAULT_PLACES_BBOX, loadPlacesData } from './lib/places';
import { savePlaces } from './lib/save-places';

const importEnvSchema = databaseEnvSchema.extend({
  PLACES_BBOX: bboxSchema.prefault(DEFAULT_PLACES_BBOX),
  OVERPASS_URL: z.url({ protocol: /^https?$/ }).default('https://overpass-api.de/api/interpreter'),
});

const { values: flags } = parseArgs({
  options: { refresh: { type: 'boolean', default: false } },
});

const log = (line: string) => {
  console.log(line);
};

async function main(): Promise<void> {
  const env = loadEnv(importEnvSchema);
  const bbox = env.PLACES_BBOX;
  log(
    `Bounding box: south ${bbox.south}, west ${bbox.west}, north ${bbox.north}, east ${bbox.east}`,
  );

  const elements = await loadPlacesData({
    url: env.OVERPASS_URL,
    query: buildPlacesQuery(bbox),
    cachePath: `${REPO_ROOT}data/places.osm.json`,
    refresh: flags.refresh,
    log,
  });

  const rows = buildPlaces(elements);
  const byKind = new Map<string, number>();
  for (const row of rows) byKind.set(row.kind, (byKind.get(row.kind) ?? 0) + 1);
  log(`Places: ${rows.length} (from ${elements.length} map elements)`);
  log(
    [...byKind]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 12)
      .map(([kind, total]) => `  ${kind}: ${total}`)
      .join('\n'),
  );
  if (rows.length === 0) throw new Error('No places found; nothing was imported.');

  const database = createDatabase(env.DATABASE_URL);
  try {
    log('Writing to the database...');
    await savePlaces(database.db, rows);
    log('Import complete. Restart the API to load the new places.');
  } finally {
    await database.close();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
