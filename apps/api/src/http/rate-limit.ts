/**
 * Request limits, counted in memory (the API runs as a single instance).
 *
 * Clients are told apart by IP address. Behind proxies, TRUST_PROXY must match
 * the number of proxies, or everyone shares the proxy's address.
 */
import type { ApiError } from '@trf/shared';
import type { Request, RequestHandler } from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { clientAddress } from './client-address';

export interface Limit {
  limit: number;
  windowMs: number;
}

const MINUTE = 60_000;

export const DEFAULT_RATE_LIMITS = {
  /** Everything except /health. The map makes many small requests. */
  general: { limit: 300, windowMs: MINUTE },
  route: { limit: 60, windowMs: MINUTE },
  /** Five searches over the whole city: the most expensive request. */
  compare: { limit: 10, windowMs: MINUTE },
  /** Login and registration, per client. */
  auth: { limit: 10, windowMs: 15 * MINUTE },
  /** Failed logins for one email, from any address. */
  loginPerEmail: { limit: 20, windowMs: 15 * MINUTE },
  /** Reports per signed-in user. */
  incidentReport: { limit: 20, windowMs: 60 * MINUTE },
  placeSearch: { limit: 20, windowMs: MINUTE },
} satisfies Record<string, Limit>;

export type RateLimitSettings = Record<keyof typeof DEFAULT_RATE_LIMITS, Limit>;
export type RateLimiters = Record<keyof RateLimitSettings, RequestHandler>;

const emailSchema = z.object({ email: z.string().trim().toLowerCase().min(1).max(254) });

/** `false` turns limiting off (tests and local load testing only). */
export function createRateLimiters(
  settings: RateLimitSettings | false,
  proxySecret?: string,
): RateLimiters {
  const byAddress = (req: Request) => ipKeyGenerator(clientAddress(req, proxySecret));
  const build = (
    name: keyof RateLimitSettings,
    extra: { key?: (req: Request) => string; failuresOnly?: boolean } = {},
  ): RequestHandler => {
    if (!settings)
      return (_req, _res, next) => {
        next();
      };
    const { limit, windowMs } = settings[name];
    return rateLimit({
      limit,
      windowMs,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      identifier: name,
      requestPropertyName: `rateLimit_${name}`,
      keyGenerator: extra.key ?? byAddress,
      skipSuccessfulRequests: extra.failuresOnly ?? false,
      handler: (_req, res) => {
        res.status(429).json({
          error: {
            code: 'RATE_LIMITED',
            message: 'Too many requests. Wait a moment and try again.',
          },
        } satisfies ApiError);
      },
    });
  };

  return {
    general: build('general'),
    route: build('route'),
    compare: build('compare'),
    auth: build('auth'),
    loginPerEmail: build('loginPerEmail', {
      key: (req) => {
        const body = emailSchema.safeParse(req.body);
        return body.success ? `email:${body.data.email}` : byAddress(req);
      },
      failuresOnly: true,
    }),
    incidentReport: build('incidentReport', {
      key: (req) => (req.user ? `user:${req.user.id}` : byAddress(req)),
    }),
    placeSearch: build('placeSearch'),
  };
}
