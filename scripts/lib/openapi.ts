/**
 * The OpenAPI 3.1 description of the API, built from the same Zod schemas that
 * validate requests and that the web app uses to check responses.
 */
import {
  adminIncidentListResponseSchema,
  adminStatsResponseSchema,
  apiErrorSchema,
  compareRequestSchema,
  compareResponseSchema,
  createIncidentSchema,
  createSavedRouteSchema,
  graphBoundsResponseSchema,
  healthResponseSchema,
  historyResponseSchema,
  incidentListResponseSchema,
  incidentResponseSchema,
  loginSchema,
  nodeActionsResponseSchema,
  placeListResponseSchema,
  registerSchema,
  routeRequestSchema,
  routeResponseSchema,
  savedRouteListResponseSchema,
  savedRouteResponseSchema,
  simulateTrafficSchema,
  snappedPointSchema,
  traceResponseSchema,
  trafficResponseSchema,
  trafficScenarioResponseSchema,
  userResponseSchema,
  ALGORITHMS,
} from '@trf/shared';
import { z } from 'zod';

type Schema = z.ZodType;
type Json = Record<string, unknown>;

interface Parameter {
  name: string;
  in: 'query' | 'path';
  required?: boolean;
  description?: string;
  schema: Json;
}

export interface Operation {
  method: 'get' | 'post' | 'delete';
  path: string;
  tag: string;
  summary: string;
  /** public: no session needed. user, admin: the session cookie is required. */
  access?: 'user' | 'admin';
  parameters?: Parameter[];
  body?: Schema;
  /** Successful responses: status to schema, or null for no body. */
  ok: Record<number, Schema | null>;
  /** Error statuses beyond the ones every operation can return. */
  errors?: number[];
}

const query = (name: string, schema: Json, required = false, description?: string): Parameter => ({
  name,
  in: 'query',
  required,
  schema,
  ...(description ? { description } : {}),
});
const idParameter: Parameter = {
  name: 'id',
  in: 'path',
  required: true,
  schema: { type: 'integer', minimum: 1 },
};
const timestamp = { type: 'string', format: 'date-time' };
const algorithm = { type: 'string', enum: [...ALGORITHMS] };

export const OPERATIONS: Operation[] = [
  {
    method: 'get',
    path: '/health',
    tag: 'System',
    summary: 'Database and road-graph check. Never rate limited.',
    ok: { 200: healthResponseSchema },
    errors: [503],
  },
  {
    method: 'get',
    path: '/graph/bounds',
    tag: 'Graph',
    summary: 'Node and edge counts and the bounding box',
    ok: { 200: graphBoundsResponseSchema },
  },
  {
    method: 'get',
    path: '/graph/nearest',
    tag: 'Graph',
    summary: 'Snap a point to the nearest node, within 2 km',
    parameters: [
      query('lat', { type: 'number', minimum: -90, maximum: 90 }, true),
      query('lng', { type: 'number', minimum: -180, maximum: 180 }, true),
    ],
    ok: { 200: snappedPointSchema },
    errors: [422, 503],
  },
  {
    method: 'get',
    path: '/graph/nodes/{id}/actions',
    tag: 'Graph',
    summary: "A node's outgoing edges (the actions of the search problem)",
    parameters: [idParameter, query('time', timestamp)],
    ok: { 200: nodeActionsResponseSchema },
    errors: [404, 503],
  },
  {
    method: 'post',
    path: '/route',
    tag: 'Routing',
    summary: 'Find a route with one algorithm',
    body: routeRequestSchema,
    ok: { 200: routeResponseSchema },
    errors: [422, 503],
  },
  {
    method: 'post',
    path: '/route/compare',
    tag: 'Routing',
    summary: 'Run all five algorithms on the same query. Has a stricter rate limit.',
    body: compareRequestSchema,
    ok: { 200: compareResponseSchema },
    errors: [422, 503],
  },
  {
    method: 'get',
    path: '/route/{id}/trace',
    tag: 'Routing',
    summary: 'Explored nodes of a saved search. Private to its owner and admins if signed in.',
    parameters: [
      idParameter,
      query('algorithm', algorithm, false, 'Required if the query ran several algorithms'),
    ],
    ok: { 200: traceResponseSchema },
    errors: [404, 409, 410],
  },
  {
    method: 'get',
    path: '/traffic',
    tag: 'Traffic',
    summary: 'Congestion and incidents for roads in view, major roads first',
    parameters: [
      query(
        'bbox',
        { type: 'string', example: '67.00,24.84,67.05,24.88' },
        true,
        'west,south,east,north',
      ),
      query('time', timestamp),
      query('limit', { type: 'integer', minimum: 1, maximum: 3000, default: 1500 }),
    ],
    ok: { 200: trafficResponseSchema },
    errors: [503],
  },
  {
    method: 'get',
    path: '/search/streets',
    tag: 'Search',
    summary: 'Street names in the imported graph',
    parameters: [query('q', { type: 'string', minLength: 2, maxLength: 80 }, true)],
    ok: { 200: placeListResponseSchema },
  },
  {
    method: 'get',
    path: '/search/suggest',
    tag: 'Search',
    summary: 'Suggestions while typing: imported places, then street names',
    parameters: [query('q', { type: 'string', minLength: 2, maxLength: 80 }, true)],
    ok: { 200: placeListResponseSchema },
  },
  {
    method: 'get',
    path: '/search/places',
    tag: 'Search',
    summary: 'Landmarks through OpenStreetMap Nominatim',
    parameters: [query('q', { type: 'string', minLength: 2, maxLength: 80 }, true)],
    ok: { 200: placeListResponseSchema },
    errors: [404, 502],
  },
  {
    method: 'post',
    path: '/auth/register',
    tag: 'Accounts',
    summary: 'Create an account and sign in',
    body: registerSchema,
    ok: { 201: userResponseSchema },
    errors: [409],
  },
  {
    method: 'post',
    path: '/auth/login',
    tag: 'Accounts',
    summary: 'Sign in; sets the session cookie',
    body: loginSchema,
    ok: { 200: userResponseSchema },
    errors: [401],
  },
  {
    method: 'post',
    path: '/auth/logout',
    tag: 'Accounts',
    summary: 'Clear the session cookie',
    ok: { 204: null },
  },
  {
    method: 'get',
    path: '/auth/me',
    tag: 'Accounts',
    summary: 'The signed-in user',
    access: 'user',
    ok: { 200: userResponseSchema },
  },
  {
    method: 'get',
    path: '/incidents',
    tag: 'Incidents',
    summary: 'Current and scheduled incidents. The reporter is never shown.',
    ok: { 200: incidentListResponseSchema },
  },
  {
    method: 'get',
    path: '/incidents/{id}',
    tag: 'Incidents',
    summary: 'One incident',
    parameters: [idParameter],
    ok: { 200: incidentResponseSchema },
    errors: [404],
  },
  {
    method: 'post',
    path: '/incidents',
    tag: 'Incidents',
    summary: 'Report a closure, accident or roadwork',
    access: 'user',
    body: createIncidentSchema,
    ok: { 201: incidentResponseSchema },
    errors: [404],
  },
  {
    method: 'delete',
    path: '/incidents/{id}',
    tag: 'Incidents',
    summary: 'Resolve an incident (its reporter or an admin)',
    access: 'user',
    parameters: [idParameter],
    ok: { 204: null },
    errors: [404],
  },
  {
    method: 'get',
    path: '/saved-routes',
    tag: 'My data',
    summary: 'Your saved routes',
    access: 'user',
    ok: { 200: savedRouteListResponseSchema },
  },
  {
    method: 'post',
    path: '/saved-routes',
    tag: 'My data',
    summary: 'Save a route (at most 100)',
    access: 'user',
    body: createSavedRouteSchema,
    ok: { 201: savedRouteResponseSchema },
    errors: [409],
  },
  {
    method: 'delete',
    path: '/saved-routes/{id}',
    tag: 'My data',
    summary: 'Delete one of your saved routes',
    access: 'user',
    parameters: [idParameter],
    ok: { 204: null },
    errors: [404],
  },
  {
    method: 'get',
    path: '/history',
    tag: 'My data',
    summary: 'Your searches, newest first',
    access: 'user',
    parameters: [
      query('limit', { type: 'integer', minimum: 1, maximum: 50, default: 20 }),
      query('offset', { type: 'integer', minimum: 0, default: 0 }),
    ],
    ok: { 200: historyResponseSchema },
  },
  {
    method: 'get',
    path: '/admin/stats',
    tag: 'Admin',
    summary: 'Usage totals and per-algorithm averages',
    access: 'admin',
    ok: { 200: adminStatsResponseSchema },
  },
  {
    method: 'get',
    path: '/admin/incidents',
    tag: 'Admin',
    summary: 'All recent incidents with reporters, for moderation',
    access: 'admin',
    ok: { 200: adminIncidentListResponseSchema },
  },
  {
    method: 'get',
    path: '/admin/traffic',
    tag: 'Admin',
    summary: 'The traffic scenario in force',
    access: 'admin',
    ok: { 200: trafficScenarioResponseSchema },
  },
  {
    method: 'post',
    path: '/admin/traffic/simulate',
    tag: 'Admin',
    summary: 'Force a scenario on live traffic for a while, or return to normal',
    access: 'admin',
    body: simulateTrafficSchema,
    ok: { 200: trafficScenarioResponseSchema },
  },
];

const schemaOf = (schema: Schema, io: 'input' | 'output'): Json => {
  const { $schema: _dialect, ...json } = z.toJSONSchema(schema, {
    io,
    unrepresentable: 'any',
  }) as Json;
  return json;
};

const ERROR_TEXT: Record<number, string> = {
  400: 'Invalid input',
  401: 'Not signed in, or wrong credentials',
  403: 'Not allowed (role, ownership or website origin)',
  404: 'Not found',
  409: 'Conflicts with existing data',
  410: 'No longer available',
  413: 'Request body over 10 kB',
  422: 'No road near a point',
  429: 'Rate limit reached',
  500: 'Unexpected error',
  502: 'An outside service failed',
  503: 'Database or road graph unavailable',
};

function errorStatuses(operation: Operation): number[] {
  const statuses = new Set([429, 500, ...(operation.errors ?? [])]);
  if (operation.path === '/health') statuses.delete(429);
  if (operation.parameters || operation.body) statuses.add(400);
  if (operation.body) statuses.add(413);
  if (operation.access) statuses.add(401);
  if (operation.access === 'admin' || operation.method !== 'get') statuses.add(403);
  return [...statuses].sort((a, b) => a - b);
}

const jsonContent = (schema: Json) => ({ 'application/json': { schema } });

export function buildOpenApi(): Json {
  const paths: Record<string, Record<string, Json>> = {};
  for (const operation of OPERATIONS) {
    const responses: Record<string, Json> = {};
    for (const [status, schema] of Object.entries(operation.ok)) {
      responses[status] = {
        description: 'Success',
        ...(schema ? { content: jsonContent(schemaOf(schema, 'output')) } : {}),
      };
    }
    for (const status of errorStatuses(operation)) {
      responses[String(status)] ??= {
        description: ERROR_TEXT[status] ?? 'Error',
        content: jsonContent(
          // The health check answers 503 with its normal body.
          operation.path === '/health' && status === 503
            ? schemaOf(healthResponseSchema, 'output')
            : { $ref: '#/components/schemas/Error' },
        ),
      };
    }
    (paths[operation.path] ??= {})[operation.method] = {
      tags: [operation.tag],
      summary: operation.summary,
      ...(operation.access
        ? {
            security: [{ sessionCookie: [] }],
            description:
              operation.access === 'admin' ? 'Requires the admin role.' : 'Requires signing in.',
          }
        : {}),
      ...(operation.parameters ? { parameters: operation.parameters } : {}),
      ...(operation.body
        ? {
            requestBody: {
              required: true,
              content: jsonContent(schemaOf(operation.body, 'input')),
            },
          }
        : {}),
      responses,
    };
  }

  return {
    openapi: '3.1.0',
    info: {
      title: 'Smart Traffic Route Finder API',
      version: '1.0.0',
      description:
        'Route finding on the Karachi road network with AI search algorithms. Browser writes must come from an allowed origin. Errors have the shape { error: { code, message } }.',
    },
    servers: [{ url: '/api/v1' }],
    paths,
    components: {
      schemas: { Error: schemaOf(apiErrorSchema, 'output') },
      securitySchemes: { sessionCookie: { type: 'apiKey', in: 'cookie', name: 'session' } },
    },
  };
}
