/**
 * Named places for search: neighbourhoods, chowks, landmarks, shops and so on, read
 * from OpenStreetMap through Overpass. Pure functions plus one cached download; the
 * database write lives in save-places.ts.
 */
import { mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { z } from 'zod';
import type { BoundingBox } from './bbox';
import { download, readIfPresent, writeAtomically } from './overpass';

export interface PlaceRow {
  osmRef: string;
  name: string;
  altNames: string[];
  kind: string;
  detail: string;
  importance: number;
  lat: number;
  lng: number;
}

/** Karachi and its surroundings: much larger than the road map, so places outside it are still found. */
export const DEFAULT_PLACES_BBOX = '24.70,66.60,25.40,67.50';

const AREA_PLACES = 'city|town|suburb|neighbourhood|quarter|city_district|locality|village|hamlet';
const AMENITIES = [
  'hospital',
  'clinic',
  'university',
  'college',
  'school',
  'marketplace',
  'bus_station',
  'place_of_worship',
  'police',
  'courthouse',
  'townhall',
  'library',
  'theatre',
  'cinema',
  'restaurant',
  'cafe',
  'fast_food',
  'bank',
  'fuel',
].join('|');

export function buildPlacesQuery({ south, west, north, east }: BoundingBox): string {
  return [
    `[out:json][timeout:240][bbox:${south},${west},${north},${east}];`,
    '(',
    `  nwr["name"]["place"~"^(${AREA_PLACES}|square)$"];`,
    '  nwr["name"]["shop"~"^(mall|supermarket|department_store)$"];',
    `  nwr["name"]["amenity"~"^(${AMENITIES})$"];`,
    '  nwr["name"]["tourism"~"^(attraction|museum|hotel|zoo|theme_park|gallery|viewpoint|guest_house)$"];',
    '  nwr["name"]["leisure"~"^(park|stadium|sports_centre|golf_course|garden|marina)$"];',
    '  nwr["name"]["railway"~"^(station|halt)$"];',
    '  nwr["name"]["aeroway"~"^(aerodrome|terminal)$"];',
    '  nwr["name"]["historic"];',
    // Chowks are mostly junction nodes whose only clue is the word in the name.
    '  nwr["name"~"chowk|chowrangi|chorangi|underpass|flyover|roundabout|interchange",i]["highway"];',
    ');',
    'out center tags;',
  ].join('\n');
}

const elementSchema = z.object({
  type: z.enum(['node', 'way', 'relation']),
  id: z.number().int(),
  lat: z.number().optional(),
  lon: z.number().optional(),
  center: z.object({ lat: z.number(), lon: z.number() }).optional(),
  tags: z.record(z.string(), z.string()).default({}),
});

const responseSchema = z.object({
  elements: z.array(elementSchema),
  remark: z.string().optional(),
});

export type PlaceElement = z.infer<typeof elementSchema>;

export function parsePlacesResponse(raw: string): PlaceElement[] {
  const response = responseSchema.parse(JSON.parse(raw));
  if (response.remark?.includes('error')) {
    throw new Error(`Overpass returned incomplete data: ${response.remark}`);
  }
  if (response.elements.length === 0) {
    throw new Error('Overpass returned no places. Check the area.');
  }
  return response.elements;
}

interface Kind {
  kind: string;
  importance: number;
  /** A large place others are described as being "near". */
  area: boolean;
}

const AREA_KINDS: Record<string, Kind> = {
  city: { kind: 'City', importance: 10, area: true },
  town: { kind: 'Town', importance: 9, area: true },
  city_district: { kind: 'District', importance: 8, area: true },
  suburb: { kind: 'Neighbourhood', importance: 8, area: true },
  quarter: { kind: 'Neighbourhood', importance: 7, area: true },
  neighbourhood: { kind: 'Neighbourhood', importance: 7, area: true },
  locality: { kind: 'Area', importance: 5, area: true },
  village: { kind: 'Village', importance: 6, area: true },
  hamlet: { kind: 'Village', importance: 4, area: true },
};

const AMENITY_KINDS: Record<string, Omit<Kind, 'area'>> = {
  hospital: { kind: 'Hospital', importance: 8 },
  clinic: { kind: 'Clinic', importance: 4 },
  university: { kind: 'University', importance: 8 },
  college: { kind: 'College', importance: 6 },
  school: { kind: 'School', importance: 4 },
  marketplace: { kind: 'Market', importance: 6 },
  bus_station: { kind: 'Bus station', importance: 6 },
  place_of_worship: { kind: 'Place of worship', importance: 4 },
  police: { kind: 'Police station', importance: 3 },
  courthouse: { kind: 'Court', importance: 4 },
  townhall: { kind: 'Town hall', importance: 4 },
  library: { kind: 'Library', importance: 3 },
  theatre: { kind: 'Theatre', importance: 4 },
  cinema: { kind: 'Cinema', importance: 4 },
  restaurant: { kind: 'Restaurant', importance: 2 },
  cafe: { kind: 'Cafe', importance: 2 },
  fast_food: { kind: 'Fast food', importance: 2 },
  bank: { kind: 'Bank', importance: 2 },
  fuel: { kind: 'Fuel station', importance: 2 },
};

const JUNCTION_WORDS = /chowk|chowrangi|chorangi|underpass|flyover|roundabout|interchange/i;

function classify(tags: Record<string, string>): Kind | undefined {
  const area = tags.place ? AREA_KINDS[tags.place] : undefined;
  if (area) return area;
  if (tags.place === 'square') return { kind: 'Square', importance: 5, area: false };
  if (tags.aeroway === 'aerodrome') return { kind: 'Airport', importance: 9, area: false };
  if (tags.aeroway === 'terminal') return { kind: 'Terminal', importance: 6, area: false };
  if (tags.railway === 'station' || tags.railway === 'halt') {
    return { kind: 'Railway station', importance: 7, area: false };
  }
  if (tags.shop === 'mall' || tags.shop === 'department_store') {
    return { kind: 'Mall', importance: 8, area: false };
  }
  if (tags.shop === 'supermarket') return { kind: 'Supermarket', importance: 4, area: false };
  const amenity = tags.amenity ? AMENITY_KINDS[tags.amenity] : undefined;
  if (amenity) return { ...amenity, area: false };
  if (tags.tourism) return { kind: 'Attraction', importance: 6, area: false };
  if (tags.leisure) return { kind: 'Park', importance: 5, area: false };
  if (tags.historic) return { kind: 'Landmark', importance: 5, area: false };
  if (tags.highway && tags.name && JUNCTION_WORDS.test(tags.name)) {
    return { kind: 'Chowk', importance: 7, area: false };
  }
  return undefined;
}

const hasLatin = (text: string) => /[A-Za-z]/.test(text);

/** The name to show: English if the map has one, otherwise a name in Latin letters, otherwise any. */
function displayName(tags: Record<string, string>): string | undefined {
  const candidates = [tags['name:en'], tags.name, tags.int_name, tags['name:ur']].filter(
    (value): value is string => Boolean(value?.trim()),
  );
  return candidates.find(hasLatin) ?? candidates[0];
}

const NAME_KEYS = [
  'name',
  'name:en',
  'name:ur',
  'int_name',
  'alt_name',
  'old_name',
  'short_name',
  'official_name',
  'loc_name',
];

function allNames(tags: Record<string, string>, shown: string): string[] {
  const names = new Set<string>();
  for (const key of NAME_KEYS) {
    for (const part of (tags[key] ?? '').split(';')) {
      const name = part.trim();
      if (name && name !== shown) names.add(name);
    }
  }
  return [...names];
}

const pointOf = (element: PlaceElement): { lat: number; lng: number } | undefined => {
  const lat = element.lat ?? element.center?.lat;
  const lng = element.lon ?? element.center?.lon;
  return lat === undefined || lng === undefined ? undefined : { lat, lng };
};

/** Cells of about 220 m: used to drop the same place mapped twice and to find the nearest area. */
const CELL = 0.002;
const cellKey = (lat: number, lng: number) => `${Math.floor(lat / CELL)},${Math.floor(lng / CELL)}`;

const NEAR_AREA_DEGREES = 0.04; // about 4 km
const NEAR_AREA_RADIUS_CELLS = Math.ceil(NEAR_AREA_DEGREES / CELL);

/**
 * Turns Overpass elements into rows. Unnamed or unclassifiable elements are dropped,
 * a place mapped as both a node and a building outline is kept once, and every place
 * that is not itself an area is described as "near" the closest neighbourhood.
 */
export function buildPlaces(elements: readonly PlaceElement[]): PlaceRow[] {
  const rows: (PlaceRow & { area: boolean })[] = [];
  const seen = new Set<string>();

  for (const element of elements) {
    const tags = element.tags;
    const kind = classify(tags);
    const point = pointOf(element);
    const name = displayName(tags)?.trim();
    if (!kind || !point || !name) continue;

    const duplicate = `${name.toLowerCase()}|${kind.kind}|${cellKey(point.lat, point.lng)}`;
    if (seen.has(duplicate)) continue;
    seen.add(duplicate);

    rows.push({
      osmRef: `${element.type}/${element.id}`,
      name,
      altNames: allNames(tags, name),
      kind: kind.kind,
      detail: kind.kind,
      importance: kind.importance,
      lat: point.lat,
      lng: point.lng,
      area: kind.area,
    });
  }

  const areaCells = new Map<string, (typeof rows)[number][]>();
  for (const row of rows) {
    if (!row.area) continue;
    const key = cellKey(row.lat, row.lng);
    const cell = areaCells.get(key);
    if (cell) cell.push(row);
    else areaCells.set(key, [row]);
  }

  for (const row of rows) {
    if (row.area) continue;
    const near = nearestArea(areaCells, row);
    if (near) row.detail = `${row.kind} · near ${near.name}`;
  }

  return rows.map(({ area: _area, ...row }) => row);
}

function nearestArea(
  cells: ReadonlyMap<
    string,
    readonly { name: string; lat: number; lng: number; importance: number }[]
  >,
  point: { lat: number; lng: number },
) {
  const row = Math.floor(point.lat / CELL);
  const column = Math.floor(point.lng / CELL);
  let best: { name: string; lat: number; lng: number; importance: number } | undefined;
  let bestDistance = Infinity;
  for (let r = row - NEAR_AREA_RADIUS_CELLS; r <= row + NEAR_AREA_RADIUS_CELLS; r++) {
    for (let c = column - NEAR_AREA_RADIUS_CELLS; c <= column + NEAR_AREA_RADIUS_CELLS; c++) {
      for (const candidate of cells.get(`${r},${c}`) ?? []) {
        // Longitude degrees are shorter than latitude degrees here; the error is small
        // and only decides which of several nearby neighbourhoods is named.
        const distance = (candidate.lat - point.lat) ** 2 + (candidate.lng - point.lng) ** 2;
        if (distance < bestDistance) {
          bestDistance = distance;
          best = candidate;
        }
      }
    }
  }
  return best && bestDistance <= NEAR_AREA_DEGREES ** 2 ? best : undefined;
}

export interface LoadPlacesOptions {
  url: string;
  query: string;
  cachePath: string;
  refresh: boolean;
  log: (line: string) => void;
  fetchRaw?: typeof download;
}

/** Like loadRoadData: the raw response is cached, with the query that produced it beside it. */
export async function loadPlacesData(options: LoadPlacesOptions): Promise<PlaceElement[]> {
  const { url, query, cachePath, refresh, log, fetchRaw = download } = options;
  const metaPath = `${cachePath}.query`;

  if (!refresh) {
    const [cached, cachedQuery] = await Promise.all([
      readIfPresent(cachePath),
      readIfPresent(metaPath),
    ]);
    if (cached !== undefined && cachedQuery === query) {
      log(`Using cached Overpass response: ${cachePath} (use --refresh to download again)`);
      return parsePlacesResponse(cached);
    }
  }

  log(`Downloading places from ${url} ...`);
  const raw = await fetchRaw(url, query, log);
  const elements = parsePlacesResponse(raw);
  await mkdir(dirname(cachePath), { recursive: true });
  await writeAtomically(cachePath, raw);
  await writeAtomically(metaPath, query);
  log(`Cached raw response (${(raw.length / 1e6).toFixed(1)} MB) at ${cachePath}`);
  return elements;
}
