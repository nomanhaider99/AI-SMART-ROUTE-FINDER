import { z } from 'zod';

export interface BoundingBox {
  south: number;
  west: number;
  north: number;
  east: number;
}

/** A non-empty decimal number within +/- `limit`. (Coercion alone would read "" as 0.) */
const coordinate = (limit: number) =>
  z.string().min(1).transform(Number).pipe(z.number().min(-limit).max(limit));

/** Parses "south,west,north,east". */
export const bboxSchema = z
  .string()
  .transform((value) => value.split(',').map((part) => part.trim()))
  .pipe(
    z.tuple([coordinate(90), coordinate(180), coordinate(90), coordinate(180)], {
      error: 'expected "south,west,north,east" in decimal degrees',
    }),
  )
  .transform(([south, west, north, east]): BoundingBox => ({ south, west, north, east }))
  .refine((box) => box.south < box.north && box.west < box.east, {
    error: 'south must be below north, and west must be left of east',
  });

export const DEFAULT_BBOX = '24.780,66.970,24.970,67.150';

export const contains = (box: BoundingBox, point: { lat: number; lng: number }): boolean =>
  point.lat >= box.south &&
  point.lat <= box.north &&
  point.lng >= box.west &&
  point.lng <= box.east;
