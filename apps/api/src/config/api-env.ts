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
  CORS_ORIGIN: z
    .string()
    .default('http://localhost:3000')
    .transform((value) => value.split(',').map((origin) => origin.trim()))
    .pipe(z.array(z.url({ protocol: /^https?$/ }))),
});
export const apiEnvSchema = envShape.refine(
  (env) => env.NODE_ENV !== 'production' || env.COOKIE_SECURE,
  { path: ['COOKIE_SECURE'], error: 'cannot be disabled in production' },
);
export type ApiEnv = z.output<typeof apiEnvSchema>;
