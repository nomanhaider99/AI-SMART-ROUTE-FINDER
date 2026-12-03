import { places, type Database } from '@trf/api/db';
import { sql } from 'drizzle-orm';
import type { PlaceRow } from './places';

// Nine columns per row, so 2000 rows stay well below Postgres's 65535 bind parameters.
const BATCH_SIZE = 2000;

/** Replaces all stored places in one transaction: the old list stays if anything fails. */
export async function savePlaces(db: Database, rows: readonly PlaceRow[]): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.execute(sql`truncate table ${places} restart identity`);
    for (let start = 0; start < rows.length; start += BATCH_SIZE) {
      await tx.insert(places).values(rows.slice(start, start + BATCH_SIZE));
    }
  });
}
