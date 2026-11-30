import type { UserRole } from '@trf/shared';
import type { Request, RequestHandler, Response } from 'express';
import { z } from 'zod';
import { HttpError } from '../http/errors';
import { SESSION_SECONDS, type TokenService } from './tokens';
import type { UserRepository } from './user-repository';

export const SESSION_COOKIE = 'session';

export interface AuthUser {
  id: number;
  email: string;
  role: UserRole;
}

declare module 'express-serve-static-core' {
  interface Request {
    user?: AuthUser;
  }
}

export interface AuthDependencies {
  users: UserRepository;
  tokens: TokenService;
  /** Send the cookie only over HTTPS (browsers also allow http://localhost). */
  cookieSecure: boolean;
}

const cookiesSchema = z.object({ [SESSION_COOKIE]: z.string().max(4096) });

async function userFromRequest(
  req: Request,
  { users, tokens }: AuthDependencies,
): Promise<AuthUser | undefined> {
  const cookies = cookiesSchema.safeParse(req.cookies);
  if (!cookies.success) return undefined;
  const userId = await tokens.verify(cookies.data[SESSION_COOKIE]);
  if (userId === undefined) return undefined;
  const user = await users.findById(userId);
  return user && { id: user.id, email: user.email, role: user.role };
}

/** Sets `req.user` when there is a valid session; anonymous requests pass. */
export const optionalAuth =
  (deps: AuthDependencies): RequestHandler =>
  async (req, _res, next) => {
    const user = await userFromRequest(req, deps);
    if (user) req.user = user;
    next();
  };

export const requireAuth =
  (deps: AuthDependencies): RequestHandler =>
  async (req, _res, next) => {
    const user = await userFromRequest(req, deps);
    if (!user) throw new HttpError(401, 'UNAUTHENTICATED', 'Please log in');
    req.user = user;
    next();
  };

/** Use after `requireAuth`. */
export const requireRole =
  (...roles: UserRole[]): RequestHandler =>
  (req, _res, next) => {
    if (!req.user) throw new HttpError(401, 'UNAUTHENTICATED', 'Please log in');
    if (!roles.includes(req.user.role)) {
      throw new HttpError(403, 'FORBIDDEN', 'You do not have permission to do this');
    }
    next();
  };

/** The signed-in user, for handlers behind `requireAuth`. */
export function currentUser(req: Request): AuthUser {
  if (!req.user) throw new HttpError(401, 'UNAUTHENTICATED', 'Please log in');
  return req.user;
}

const cookieOptions = (secure: boolean) =>
  ({ httpOnly: true, secure, sameSite: 'lax', path: '/' }) as const;

export function setSessionCookie(res: Response, token: string, secure: boolean): void {
  res.cookie(SESSION_COOKIE, token, { ...cookieOptions(secure), maxAge: SESSION_SECONDS * 1000 });
}

export function clearSessionCookie(res: Response, secure: boolean): void {
  res.clearCookie(SESSION_COOKIE, cookieOptions(secure));
}
