/**
 * The most recent trip in this browser tab, so the /problem page can show it when
 * opened from the menu. Kept in session storage; never sent anywhere.
 */
import { ALGORITHMS } from '@trf/shared';
import { z } from 'zod';

const KEY = 'trf:last-trip';

const schema = z.object({
  query: z.string(),
  solution: z
    .object({
      algorithm: z.enum(ALGORITHMS),
      found: z.boolean(),
      cost: z.number().nullable(),
      edges: z.number(),
    })
    .optional(),
});
export type LastTrip = z.infer<typeof schema>;

export function rememberTrip(trip: LastTrip): void {
  // A visit with no points yet must not erase the previous trip.
  if (!trip.query.includes('from=')) return;
  try {
    sessionStorage.setItem(KEY, JSON.stringify(trip));
  } catch {
    // Storage can be unavailable (private browsing); the page still works.
  }
}

export function recallTrip(): LastTrip | undefined {
  try {
    const parsed = schema.safeParse(JSON.parse(sessionStorage.getItem(KEY) ?? 'null'));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}
