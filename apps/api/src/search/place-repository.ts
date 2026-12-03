import type { Database } from '../db';
import { places } from '../db/schema';
import type { PlaceRecord } from './place-index';

/** Every imported place. A few tens of thousands of small rows. */
export async function loadPlaceRecords(db: Database): Promise<PlaceRecord[]> {
  return db
    .select({
      name: places.name,
      altNames: places.altNames,
      kind: places.kind,
      detail: places.detail,
      importance: places.importance,
      lat: places.lat,
      lng: places.lng,
    })
    .from(places);
}
