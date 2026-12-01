import { loginSchema, registerSchema, type UserResponse } from '@trf/shared';
import { Router } from 'express';
import {
  clearSessionCookie,
  currentUser,
  requireAuth,
  setSessionCookie,
  type AuthDependencies,
  type AuthUser,
} from '../auth/middleware';
import { hashPassword, verifyPassword } from '../auth/password';
import { HttpError } from '../http/errors';
import type { RateLimiters } from '../http/rate-limit';

const toResponse = ({ id, email, role }: AuthUser): UserResponse => ({
  user: { id, email, role },
});

export function createAuthRouter(auth: AuthDependencies, limits: RateLimiters): Router {
  const router = Router();
  // Checked when an email is unknown, so both failures take the same time.
  let decoyHash: Promise<string> | undefined;

  router.post('/register', limits.auth, async (req, res) => {
    const { email, password } = registerSchema.parse(req.body);
    const user = await auth.users.create(email, await hashPassword(password));
    if (!user) throw new HttpError(409, 'EMAIL_TAKEN', 'That email is already registered');
    setSessionCookie(res, await auth.tokens.sign(user.id), auth.cookieSecure);
    res.status(201).json(toResponse(user));
  });

  router.post('/login', limits.auth, limits.loginPerEmail, async (req, res) => {
    const { email, password } = loginSchema.parse(req.body);
    const user = await auth.users.findByEmail(email);
    decoyHash ??= hashPassword('decoy password, never a real one');
    const matches = await verifyPassword(user?.passwordHash ?? (await decoyHash), password);
    if (!user || !matches) {
      throw new HttpError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect');
    }
    setSessionCookie(res, await auth.tokens.sign(user.id), auth.cookieSecure);
    res.json(toResponse(user));
  });

  router.post('/logout', (_req, res) => {
    clearSessionCookie(res, auth.cookieSecure);
    res.status(204).end();
  });

  router.get('/me', requireAuth(auth), (req, res) => {
    res.json(toResponse(currentUser(req)));
  });

  return router;
}
