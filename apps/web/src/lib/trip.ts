/** A trip as it appears in the URL, so it can be shared, saved and reopened. */
import {
  ALGORITHMS,
  ROUTE_MODES,
  type Algorithm,
  type LatLngInput,
  type RouteMode,
} from '@trf/shared';
import { LOCAL_TIME_PATTERN } from './format';

export interface TripParams {
  from?: LatLngInput | undefined;
  to?: LatLngInput | undefined;
  algorithm: Algorithm;
  mode: RouteMode;
  /** Karachi local time (`datetime-local` format), or null to leave now. */
  departure: string | null;
}

export const DEFAULT_TRIP: TripParams = { algorithm: 'astar', mode: 'fastest', departure: null };

function parsePoint(value: string | null): LatLngInput | undefined {
  const parts = value?.split(',');
  if (parts?.length !== 2 || parts.some((part) => part.trim() === '')) return undefined;
  const [lat = Number.NaN, lng = Number.NaN] = parts.map(Number);
  return Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : undefined;
}

const oneOf = <T extends string>(options: readonly T[], value: string | null, fallback: T): T =>
  options.find((option) => option === value) ?? fallback;

/** Anything invalid in the URL is ignored rather than trusted. */
export function parseTrip(params: { get(name: string): string | null }): TripParams {
  const departure = params.get('at');
  return {
    from: parsePoint(params.get('from')),
    to: parsePoint(params.get('to')),
    algorithm: oneOf(ALGORITHMS, params.get('alg'), DEFAULT_TRIP.algorithm),
    mode: oneOf(ROUTE_MODES, params.get('mode'), DEFAULT_TRIP.mode),
    departure: departure && LOCAL_TIME_PATTERN.test(departure) ? departure : null,
  };
}

const formatPoint = ({ lat, lng }: LatLngInput): string => `${lat.toFixed(6)},${lng.toFixed(6)}`;

export function tripToQuery(trip: TripParams, extra: Record<string, string> = {}): string {
  const params = new URLSearchParams();
  if (trip.from) params.set('from', formatPoint(trip.from));
  if (trip.to) params.set('to', formatPoint(trip.to));
  params.set('alg', trip.algorithm);
  params.set('mode', trip.mode);
  if (trip.departure) params.set('at', trip.departure);
  for (const [key, value] of Object.entries(extra)) params.set(key, value);
  return params.toString();
}

/**
 * Where to go after logging in. Only paths on this site are allowed, so a link
 * cannot send a user to another website after they sign in.
 */
export function safeNextPath(value: string | null): string {
  if (!value?.startsWith('/') || value.startsWith('//') || value.includes('\\')) return '/map';
  return value;
}
