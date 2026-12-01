/**
 * Runs before API requests are rewritten to the API (see next.config.ts) and
 * controls which client-address headers they carry.
 */
import { NextResponse, type NextRequest } from 'next/server';
import { forwardHeaders } from '@/lib/forward-headers';

export function proxy(request: NextRequest): NextResponse {
  return NextResponse.next({
    request: {
      headers: forwardHeaders(request.headers, {
        secret: process.env.PROXY_SECRET,
        clientIpHeader: process.env.CLIENT_IP_HEADER,
      }),
    },
  });
}

export const config = { matcher: '/api/v1/:path*' };
