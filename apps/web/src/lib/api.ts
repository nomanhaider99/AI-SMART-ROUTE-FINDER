/**
 * Typed client for the REST API. Requests go to the same origin (Next.js rewrites
 * them to the API), so the session cookie is sent automatically. Every response
 * is validated against the shared schema, so a mismatch fails loudly.
 */
import {
  adminIncidentListResponseSchema,
  adminStatsResponseSchema,
  apiErrorSchema,
  compareResponseSchema,
  graphBoundsResponseSchema,
  historyResponseSchema,
  incidentListResponseSchema,
  incidentResponseSchema,
  nodeActionsResponseSchema,
  placeListResponseSchema,
  routeResponseSchema,
  savedRouteListResponseSchema,
  savedRouteResponseSchema,
  snappedPointSchema,
  traceResponseSchema,
  trafficResponseSchema,
  trafficScenarioResponseSchema,
  userResponseSchema,
  type SimulateTrafficRequest,
  type Algorithm,
  type BoundingBoxInput,
  type CreateIncidentRequest,
  type CreateSavedRouteRequest,
  type LatLngInput,
  type RouteMode,
} from '@trf/shared';
import type { z } from 'zod';

export class ApiRequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ApiRequestError';
  }
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'DELETE';
  body?: unknown;
  signal?: AbortSignal | undefined;
}

async function send(path: string, { method = 'GET', body, signal }: RequestOptions) {
  let response: Response;
  try {
    response = await fetch(`/api/v1${path}`, {
      method,
      credentials: 'same-origin',
      ...(body === undefined
        ? {}
        : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
      ...(signal ? { signal } : {}),
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new ApiRequestError(0, 'NETWORK', 'Cannot reach the server. Check your connection.');
  }
  if (response.ok) return response;

  const parsed = apiErrorSchema.safeParse(await response.json().catch(() => undefined));
  throw new ApiRequestError(
    response.status,
    parsed.success ? parsed.data.error.code : 'UNKNOWN',
    parsed.success
      ? parsed.data.error.message
      : `The server could not complete the request (${response.status}). Try again.`,
  );
}

export async function request<Schema extends z.ZodType>(
  path: string,
  schema: Schema,
  options: RequestOptions = {},
): Promise<z.output<Schema>> {
  const response = await send(path, options);
  const parsed = schema.safeParse(await response.json().catch(() => undefined));
  if (!parsed.success) {
    throw new ApiRequestError(response.status, 'BAD_RESPONSE', 'The server sent unexpected data.');
  }
  return parsed.data;
}

const query = (values: Record<string, string | number | undefined>): string => {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined) params.set(key, String(value));
  }
  const text = params.toString();
  return text ? `?${text}` : '';
};

export interface TripBody {
  start: LatLngInput;
  end: LatLngInput;
  mode: RouteMode;
  departureTime?: string;
}

export const api = {
  bounds: (signal?: AbortSignal) => request('/graph/bounds', graphBoundsResponseSchema, { signal }),
  nearest: ({ lat, lng }: LatLngInput, signal?: AbortSignal) =>
    request(`/graph/nearest${query({ lat, lng })}`, snappedPointSchema, { signal }),
  nodeActions: (nodeId: number, time?: string, signal?: AbortSignal) =>
    request(`/graph/nodes/${nodeId}/actions${query({ time })}`, nodeActionsResponseSchema, {
      signal,
    }),

  route: (trip: TripBody, algorithm: Algorithm, signal?: AbortSignal) =>
    request('/route', routeResponseSchema, {
      method: 'POST',
      body: { ...trip, algorithm },
      signal,
    }),
  compare: (trip: TripBody, signal?: AbortSignal) =>
    request('/route/compare', compareResponseSchema, { method: 'POST', body: trip, signal }),
  trace: (queryId: number, algorithm: Algorithm, signal?: AbortSignal) =>
    request(`/route/${queryId}/trace${query({ algorithm })}`, traceResponseSchema, { signal }),

  traffic: (
    { west, south, east, north }: BoundingBoxInput,
    options: { time?: string | undefined; limit?: number; signal?: AbortSignal } = {},
  ) =>
    request(
      `/traffic${query({ bbox: [west, south, east, north].join(','), time: options.time, limit: options.limit })}`,
      trafficResponseSchema,
      { signal: options.signal },
    ),

  suggestPlaces: (q: string, signal?: AbortSignal) =>
    request(`/search/suggest${query({ q })}`, placeListResponseSchema, { signal }),
  searchStreets: (q: string, signal?: AbortSignal) =>
    request(`/search/streets${query({ q })}`, placeListResponseSchema, { signal }),
  searchPlaces: (q: string, signal?: AbortSignal) =>
    request(`/search/places${query({ q })}`, placeListResponseSchema, { signal }),

  me: (signal?: AbortSignal) => request('/auth/me', userResponseSchema, { signal }),
  login: (email: string, password: string) =>
    request('/auth/login', userResponseSchema, { method: 'POST', body: { email, password } }),
  register: (email: string, password: string) =>
    request('/auth/register', userResponseSchema, { method: 'POST', body: { email, password } }),
  logout: async () => {
    await send('/auth/logout', { method: 'POST' });
  },

  incidents: (signal?: AbortSignal) =>
    request('/incidents', incidentListResponseSchema, { signal }),
  reportIncident: (body: CreateIncidentRequest) =>
    request('/incidents', incidentResponseSchema, { method: 'POST', body }),
  resolveIncident: async (id: number) => {
    await send(`/incidents/${id}`, { method: 'DELETE' });
  },

  savedRoutes: (signal?: AbortSignal) =>
    request('/saved-routes', savedRouteListResponseSchema, { signal }),
  saveRoute: (body: CreateSavedRouteRequest) =>
    request('/saved-routes', savedRouteResponseSchema, { method: 'POST', body }),
  deleteSavedRoute: async (id: number) => {
    await send(`/saved-routes/${id}`, { method: 'DELETE' });
  },

  adminStats: (signal?: AbortSignal) =>
    request('/admin/stats', adminStatsResponseSchema, { signal }),
  adminIncidents: (signal?: AbortSignal) =>
    request('/admin/incidents', adminIncidentListResponseSchema, { signal }),
  adminTraffic: (signal?: AbortSignal) =>
    request('/admin/traffic', trafficScenarioResponseSchema, { signal }),
  simulateTraffic: (body: SimulateTrafficRequest) =>
    request('/admin/traffic/simulate', trafficScenarioResponseSchema, { method: 'POST', body }),

  history: (offset: number, limit = 20, signal?: AbortSignal) =>
    request(`/history${query({ limit, offset })}`, historyResponseSchema, { signal }),
};

/** A message to show for any thrown value. */
export const errorMessage = (error: unknown): string =>
  error instanceof ApiRequestError ? error.message : 'Something went wrong. Try again.';
