import type { RequestHandler } from 'express';
import { HttpError } from './errors';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Refuses state-changing requests that a browser sent from a site that is not on
 * the allowlist. CORS alone only hides the response; this stops the action. It
 * backs up the SameSite cookie. Requests without an Origin header (scripts,
 * server-to-server) are not browser cross-site requests and pass.
 */
export function requireAllowedOrigin(allowed: readonly string[]): RequestHandler {
  const origins = new Set(allowed.map((origin) => new URL(origin).origin));
  return (req, _res, next) => {
    const { origin } = req.headers;
    if (!SAFE_METHODS.has(req.method) && origin !== undefined && !origins.has(origin)) {
      throw new HttpError(403, 'ORIGIN_NOT_ALLOWED', 'Requests from this website are not allowed');
    }
    next();
  };
}
