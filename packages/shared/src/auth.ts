import { z } from 'zod';
import { USER_ROLES } from './domain';

export const MIN_PASSWORD_LENGTH = 10;
/** Bounds the work an attacker can force the password hash to do. */
export const MAX_PASSWORD_LENGTH = 128;

const email = z.string().trim().toLowerCase().pipe(z.email().max(254));

export const registerSchema = z.strictObject({
  email,
  password: z.string().min(MIN_PASSWORD_LENGTH).max(MAX_PASSWORD_LENGTH),
});
export type RegisterRequest = z.infer<typeof registerSchema>;

export const loginSchema = z.strictObject({
  email,
  password: z.string().min(1).max(MAX_PASSWORD_LENGTH),
});
export type LoginRequest = z.infer<typeof loginSchema>;

export const userResponseSchema = z.object({
  user: z.object({
    id: z.number().int(),
    email: z.string(),
    role: z.enum(USER_ROLES),
  }),
});
export type UserResponse = z.infer<typeof userResponseSchema>;
