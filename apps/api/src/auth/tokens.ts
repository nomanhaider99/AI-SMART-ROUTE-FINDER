import { jwtVerify, SignJWT } from 'jose';

const ISSUER = 'traffic-route-finder';
const AUDIENCE = 'traffic-route-finder-web';
const ALGORITHM = 'HS256';

export const SESSION_SECONDS = 24 * 60 * 60;

export interface TokenService {
  sign(userId: number, now?: Date): Promise<string>;
  /** The user id, or undefined if the token is invalid or expired. */
  verify(token: string): Promise<number | undefined>;
}

/**
 * The token only identifies the user. Their role is read from the database on
 * each request, so role changes and deleted accounts take effect immediately.
 */
export function createTokenService(secret: string): TokenService {
  const key = new TextEncoder().encode(secret);
  return {
    sign: (userId, now = new Date()) => {
      const issuedAt = Math.floor(now.getTime() / 1000);
      return new SignJWT()
        .setProtectedHeader({ alg: ALGORITHM })
        .setSubject(String(userId))
        .setIssuer(ISSUER)
        .setAudience(AUDIENCE)
        .setIssuedAt(issuedAt)
        .setExpirationTime(issuedAt + SESSION_SECONDS)
        .sign(key);
    },
    verify: async (token) => {
      try {
        const { payload } = await jwtVerify(token, key, {
          algorithms: [ALGORITHM],
          issuer: ISSUER,
          audience: AUDIENCE,
          requiredClaims: ['sub', 'exp'],
        });
        const userId = Number(payload.sub);
        return Number.isSafeInteger(userId) && userId > 0 ? userId : undefined;
      } catch {
        return undefined;
      }
    },
  };
}
