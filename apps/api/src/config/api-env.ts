import { z } from 'zod';
import { databaseEnvSchema } from './load-env';

const envShape = databaseEnvSchema.extend({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  /** Set by hosting platforms; takes precedence over API_PORT. */
  PORT: z.coerce.number().int().min(1).max(65535).optional(),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  /** DFS gives up after expanding this many nodes. */
  DFS_MAX_EXPANSIONS: z.coerce.number().int().positive().default(100_000),
  /** Signs session tokens. */
  JWT_SECRET: z.string('required; see .env.example').min(32, 'must be at least 32 characters'),
  /** Set to false only for plain-HTTP local testing with non-browser clients. */
  COOKIE_SECURE: z.stringbool().default(true),
  /** How often the traffic job recomputes live traffic. */
  TRAFFIC_TICK_MINUTES: z.coerce.number().int().min(1).max(30).default(5),
  /** Changes the simulated "random" traffic while keeping it repeatable. */
  TRAFFIC_SEED: z.coerce.number().int().default(1),
  /** Landmark search through OpenStreetMap Nominatim. Streets are searched locally. */
  GEOCODER_ENABLED: z.stringbool().default(true),
  GEOCODER_URL: z
    .url({ protocol: /^https?$/ })
    .default('https://nominatim.openstreetmap.org/search'),
  /** Nominatim requires a User-Agent that identifies the application. */
  GEOCODER_USER_AGENT: z.string().min(5).default('road-route-finder-app/0.1'),
  /** Reverse proxies in front of the API (the web proxy, the host's load balancer). */
  TRUST_PROXY: z.coerce.number().int().min(0).max(5).default(0),
  /** Shared with the web server, so it can say who its visitor is. */
  PROXY_SECRET: z.string().min(32, 'must be at least 32 characters').optional(),
  /** Only development and test may switch limits off (load tests). */
  RATE_LIMIT_ENABLED: z.stringbool().default(true),
  /** Identical searches are reused for this long. 0 disables. */
  ROUTE_CACHE_TTL_SECONDS: z.coerce.number().int().min(0).max(3600).default(60),
  /** Search animation data older than this is removed. 0 keeps it forever. */
  TRACE_RETENTION_DAYS: z.coerce.number().int().min(0).max(3650).default(7),
  OTEL_SERVICE_NAME: z.string().min(1).default('route-finder-api'),
  OTEL_TRACES_EXPORTER: z.enum(['console', 'otlp', 'none']).optional(),
  OTEL_EXPORTER_OTLP_ENDPOINT: z.url({ protocol: /^https?$/ }).optional(),
  CORS_ORIGIN: z
    .string()
    .default('http://localhost:3000')
    .transform((value) => value.split(',').map((origin) => origin.trim()))
    .pipe(z.array(z.url({ protocol: /^https?$/ }))),
});
export const apiEnvSchema = envShape
  .refine((env) => env.NODE_ENV !== 'production' || env.COOKIE_SECURE, {
    path: ['COOKIE_SECURE'],
    error: 'cannot be disabled in production',
  })
  .refine((env) => env.NODE_ENV !== 'production' || env.RATE_LIMIT_ENABLED, {
    path: ['RATE_LIMIT_ENABLED'],
    error: 'cannot be disabled in production',
  });
/** Every variable the API reads, for the documentation check. */
export const API_ENV_NAMES = Object.keys(envShape.shape);
export type ApiEnv = z.output<typeof apiEnvSchema>;
