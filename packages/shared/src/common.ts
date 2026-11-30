import { z } from 'zod';

/** Largest value of a Postgres `integer` primary key. */
export const MAX_ID = 2_147_483_647;

/** An `:id` path parameter. */
export const idParamsSchema = z.object({
  id: z
    .string()
    .regex(/^[1-9]\d*$/, 'must be a positive integer')
    .transform(Number)
    .pipe(z.number().max(MAX_ID)),
});

/** A decimal number from a query string. (Plain coercion would read "" as 0.) */
export const queryNumber = (min: number, max: number) =>
  z.string().trim().min(1).transform(Number).pipe(z.number().min(min).max(max));

/** ISO 8601 with an offset, e.g. 2026-12-01T08:30:00+05:00. */
export const timestampSchema = z.iso.datetime({ offset: true });

export const geometrySchema = z.array(z.tuple([z.number(), z.number()]));
