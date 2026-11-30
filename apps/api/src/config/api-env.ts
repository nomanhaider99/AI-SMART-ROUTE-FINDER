import { z } from 'zod';
import { databaseEnvSchema } from './load-env';

export const apiEnvSchema = databaseEnvSchema.extend({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  /** Set by hosting platforms; takes precedence over API_PORT. */
  PORT: z.coerce.number().int().min(1).max(65535).optional(),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  /** DFS gives up after expanding this many nodes. */
  DFS_MAX_EXPANSIONS: z.coerce.number().int().positive().default(100_000),
  CORS_ORIGIN: z
    .string()
    .default('http://localhost:3000')
    .transform((value) => value.split(',').map((origin) => origin.trim()))
    .pipe(z.array(z.url({ protocol: /^https?$/ }))),
});
export type ApiEnv = z.output<typeof apiEnvSchema>;
