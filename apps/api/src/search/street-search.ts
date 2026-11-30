/** Street-name search over the imported road graph. Nothing leaves the server. */
import type { Place } from '@trf/shared';
import type { GraphSnapshot, Road } from '../graph/graph-store';

const MAX_RESULTS = 6;

interface Street {
  name: string;
  searchName: string;
  /** A point on the street, near the middle of its extent. */
  lat: number;
  lng: number;
  segments: number;
}

const cache = new WeakMap<GraphSnapshot, Street[]>();

const middleOf = (road: Road) => road.geometry[Math.floor(road.geometry.length / 2)] ?? [0, 0];

function streetsOf(snapshot: GraphSnapshot): Street[] {
  const cached = cache.get(snapshot);
  if (cached) return cached;

  const byName = new Map<string, Road[]>();
  for (const road of snapshot.roads.values()) {
    if (!road.name) continue;
    const list = byName.get(road.name);
    if (list) list.push(road);
    else byName.set(road.name, [road]);
  }

  const streets = [...byName].map(([name, roads]): Street => {
    let lat = 0;
    let lng = 0;
    for (const road of roads) {
      const [roadLat, roadLng] = middleOf(road);
      lat += roadLat;
      lng += roadLng;
    }
    lat /= roads.length;
    lng /= roads.length;
    // The average may fall off the street, so use the segment nearest to it.
    let best: [number, number] = [lat, lng];
    let bestDistance = Infinity;
    for (const road of roads) {
      const [roadLat, roadLng] = middleOf(road);
      const distance = (roadLat - lat) ** 2 + (roadLng - lng) ** 2;
      if (distance < bestDistance) {
        bestDistance = distance;
        best = [roadLat, roadLng];
      }
    }
    return {
      name,
      searchName: name.toLowerCase(),
      lat: best[0],
      lng: best[1],
      segments: roads.length,
    };
  });
  cache.set(snapshot, streets);
  return streets;
}

/** Names starting with the text come first, then names containing it; longer streets first. */
export function searchStreets(snapshot: GraphSnapshot, text: string): Place[] {
  const wanted = text.toLowerCase();
  const rank = (street: Street) =>
    street.searchName.startsWith(wanted) ? 0 : street.searchName.includes(` ${wanted}`) ? 1 : 2;
  return streetsOf(snapshot)
    .filter((street) => street.searchName.includes(wanted))
    .sort((a, b) => rank(a) - rank(b) || b.segments - a.segments || a.name.localeCompare(b.name))
    .slice(0, MAX_RESULTS)
    .map(({ name, lat, lng }) => ({ label: name, detail: 'Street', lat, lng, source: 'street' }));
}
