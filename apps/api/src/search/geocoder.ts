/**
 * Landmark search through OpenStreetMap's Nominatim service, following its usage
 * policy: at most one request per second, an identifying User-Agent, cached
 * results, and only on an explicit search (never while typing).
 */
import type { Place } from '@trf/shared';
import { z } from 'zod';
import { HttpError } from '../http/errors';

export interface SearchArea {
  minLat: number;
  minLng: number;
  maxLat: number;
  maxLng: number;
}

export interface Geocoder {
  search(text: string, area: SearchArea): Promise<Place[]>;
}

const MIN_INTERVAL_MS = 1100;
const MAX_WAITING = 5;
const CACHE_SIZE = 200;
const TIMEOUT_MS = 6000;
const RESULT_LIMIT = 5;

const resultsSchema = z.array(
  z.object({
    lat: z.string().transform(Number).pipe(z.number()),
    lon: z.string().transform(Number).pipe(z.number()),
    display_name: z.string(),
  }),
);

export interface NominatimOptions {
  url: string;
  userAgent: string;
  fetch?: typeof fetch;
  minIntervalMs?: number;
}

const unavailable = () =>
  new HttpError(502, 'SEARCH_UNAVAILABLE', 'Place search is unavailable. Try again shortly.');

export function createNominatimGeocoder({
  url,
  userAgent,
  fetch: fetcher = fetch,
  minIntervalMs = MIN_INTERVAL_MS,
}: NominatimOptions): Geocoder {
  const cache = new Map<string, Place[]>();
  let queue: Promise<unknown> = Promise.resolve();
  let waiting = 0;
  let lastRequestAt = 0;

  async function request(text: string, area: SearchArea): Promise<Place[]> {
    const pause = lastRequestAt + minIntervalMs - Date.now();
    if (pause > 0) await new Promise((resolve) => setTimeout(resolve, pause));
    lastRequestAt = Date.now();

    const target = new URL(url);
    target.search = new URLSearchParams({
      format: 'jsonv2',
      q: text,
      limit: String(RESULT_LIMIT),
      viewbox: `${area.minLng},${area.maxLat},${area.maxLng},${area.minLat}`,
      bounded: '1',
      'accept-language': 'en',
    }).toString();

    let body: unknown;
    try {
      const response = await fetcher(target, {
        headers: { 'user-agent': userAgent, accept: 'application/json' },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!response.ok) throw unavailable();
      body = await response.json();
    } catch {
      throw unavailable();
    }
    const parsed = resultsSchema.safeParse(body);
    if (!parsed.success) throw unavailable();

    return parsed.data.map(({ lat, lon, display_name }) => {
      const [label = display_name, ...rest] = display_name.split(', ');
      return { label, detail: rest.slice(0, 3).join(', '), lat, lng: lon, source: 'osm' };
    });
  }

  return {
    async search(text, area) {
      const key = `${text.toLowerCase()}|${Object.values(area).join(',')}`;
      const cached = cache.get(key);
      if (cached) return cached;
      if (waiting >= MAX_WAITING) {
        throw new HttpError(429, 'SEARCH_BUSY', 'Too many searches at once. Try again shortly.');
      }
      waiting++;
      const run = queue.then(() => request(text, area));
      queue = run.catch(() => undefined);
      try {
        const places = await run;
        cache.set(key, places);
        const oldest = cache.keys().next().value;
        if (cache.size > CACHE_SIZE && oldest !== undefined) cache.delete(oldest);
        return places;
      } finally {
        waiting--;
      }
    },
  };
}
