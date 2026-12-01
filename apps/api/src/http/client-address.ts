import { createHash, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import type { Request } from 'express';

const digest = (value: string) => createHash('sha256').update(value).digest();

/**
 * Who a request is from, for rate limiting. The web server may say who its
 * visitor is, but only with the shared secret. Otherwise this is the connection's
 * address, taking TRUST_PROXY proxies into account.
 */
export function clientAddress(req: Request, proxySecret: string | undefined): string {
  const presented = req.headers['x-proxy-secret'];
  const claimed = req.headers['x-client-ip'];
  if (
    proxySecret &&
    typeof presented === 'string' &&
    typeof claimed === 'string' &&
    // Compared as hashes, so the timing reveals nothing about the secret.
    timingSafeEqual(digest(presented), digest(proxySecret)) &&
    isIP(claimed) !== 0
  ) {
    return claimed;
  }
  return req.ip ?? '';
}
