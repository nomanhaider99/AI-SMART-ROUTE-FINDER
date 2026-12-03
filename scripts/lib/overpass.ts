import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { ROAD_TYPES } from '@trf/shared';
import { z } from 'zod';
import type { BoundingBox } from './bbox';

const elementSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('node'), id: z.number().int(), lat: z.number(), lon: z.number() }),
  z.object({
    type: z.literal('way'),
    id: z.number().int(),
    nodes: z.array(z.number().int()),
    tags: z.record(z.string(), z.string()).default({}),
  }),
]);

const overpassResponseSchema = z.object({
  elements: z.array(elementSchema),
  remark: z.string().optional(),
});

export type OverpassElement = z.infer<typeof elementSchema>;
export type OverpassNode = Extract<OverpassElement, { type: 'node' }>;
export type OverpassWay = Extract<OverpassElement, { type: 'way' }>;

export function buildQuery({ south, west, north, east }: BoundingBox): string {
  const highways = ROAD_TYPES.join('|');
  return [
    `[out:json][timeout:300][bbox:${south},${west},${north},${east}];`,
    `way["highway"~"^(${highways})$"];`,
    // Return the ways plus every node they reference.
    '(._;>;);',
    'out body qt;',
  ].join('\n');
}

export function parseOverpassResponse(raw: string): OverpassElement[] {
  const response = overpassResponseSchema.parse(JSON.parse(raw));
  // Overpass reports timeouts and memory limits with HTTP 200 and partial data.
  if (response.remark?.includes('error')) {
    throw new Error(`Overpass returned incomplete data: ${response.remark}`);
  }
  if (response.elements.length === 0) {
    throw new Error('Overpass returned no road data. Check OSM_BBOX.');
  }
  return response.elements;
}

const RETRYABLE_STATUS = new Set([429, 502, 503, 504]);
const MAX_ATTEMPTS = 4;

export async function download(
  url: string,
  query: string,
  log: (line: string) => void,
): Promise<string> {
  for (let attempt = 1; ; attempt++) {
    let failure: string;
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'user-agent': 'osm-road-graph-importer/0.1', accept: 'application/json' },
        body: new URLSearchParams({ data: query }),
        signal: AbortSignal.timeout(330_000),
      });
      if (response.ok) return await response.text();
      failure = `HTTP ${response.status}`;
      if (!RETRYABLE_STATUS.has(response.status)) {
        throw new Error(`Overpass request failed: ${failure}`);
      }
    } catch (error) {
      if (error instanceof Error && error.message.startsWith('Overpass request failed')) {
        throw error;
      }
      failure = error instanceof Error ? error.message : String(error);
    }
    if (attempt >= MAX_ATTEMPTS) {
      throw new Error(`Overpass request failed after ${attempt} attempts: ${failure}`);
    }
    const waitSeconds = attempt * 15;
    log(`Overpass attempt ${attempt} failed (${failure}). Retrying in ${waitSeconds}s...`);
    await new Promise((resolve) => setTimeout(resolve, waitSeconds * 1000));
  }
}

export const readIfPresent = async (path: string): Promise<string | undefined> => {
  try {
    return await readFile(path, 'utf8');
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return undefined;
    throw error;
  }
};

/** Writes via a temporary file, so an interrupted run never leaves half a cache. */
export const writeAtomically = async (path: string, content: string): Promise<void> => {
  await writeFile(`${path}.tmp`, content, 'utf8');
  await rename(`${path}.tmp`, path);
};

export interface LoadOptions {
  url: string;
  query: string;
  cachePath: string;
  refresh: boolean;
  log: (line: string) => void;
  fetchRaw?: typeof download;
}

/**
 * Returns road data from the cache when it was produced by the same query,
 * otherwise downloads it. The cache holds the raw Overpass response; a sidecar
 * file records the query that produced it.
 */
export async function loadRoadData(options: LoadOptions): Promise<OverpassElement[]> {
  const { url, query, cachePath, refresh, log, fetchRaw = download } = options;
  const metaPath = `${cachePath}.query`;

  if (!refresh) {
    const [cached, cachedQuery] = await Promise.all([
      readIfPresent(cachePath),
      readIfPresent(metaPath),
    ]);
    if (cached !== undefined && cachedQuery === query) {
      log(`Using cached Overpass response: ${cachePath} (use --refresh to download again)`);
      return parseOverpassResponse(cached);
    }
    if (cached !== undefined) log('Cached data is for a different query; downloading again.');
  }

  log(`Downloading road data from ${url} ...`);
  const raw = await fetchRaw(url, query, log);
  // Validate before caching, so bad responses are never stored.
  const elements = parseOverpassResponse(raw);
  await mkdir(dirname(cachePath), { recursive: true });
  await writeAtomically(cachePath, raw);
  await writeAtomically(metaPath, query);
  log(`Cached raw response (${(raw.length / 1e6).toFixed(1)} MB) at ${cachePath}`);
  return elements;
}
