import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import type { NextConfig } from 'next';

const repoRoot = fileURLToPath(new URL('../../', import.meta.url));

/** Only API_URL is taken from the repo's .env; nothing else reaches the web app. */
function apiUrl(): string {
  const envFile = `${repoRoot}.env`;
  const fromFile = existsSync(envFile) ? parseEnv(readFileSync(envFile, 'utf8')).API_URL : '';
  // Empty values count as unset.
  const value = [process.env.API_URL, fromFile].find((candidate) => candidate);
  // A hosted build without it would quietly proxy to localhost.
  if (!value && process.env.VERCEL) {
    throw new Error("Set API_URL to the API's origin in the Vercel project settings.");
  }
  return new URL(value ?? 'http://localhost:4000').origin;
}

const SECURITY_HEADERS = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' },
  // Map tile servers require a Referer; only the origin is shared.
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
  { key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' },
  {
    key: 'Content-Security-Policy',
    value: "frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'",
  },
];

const nextConfig: NextConfig = {
  headers: () => Promise.resolve([{ source: '/:path*', headers: SECURITY_HEADERS }]),
  // The repo's agent instructions live in the root CLAUDE.md; do not generate AGENTS.md.
  agentRules: false,
  turbopack: { root: repoRoot },
  transpilePackages: ['@trf/shared', '@trf/routing-core'],
  // The end-to-end tests build into their own directory.
  distDir: process.env.NEXT_DIST_DIR ?? '.next',
  poweredByHeader: false,
  // The browser talks to the API through this site, so cookies stay same-origin.
  // Note: this is read at build time.
  rewrites: () =>
    Promise.resolve([{ source: '/api/v1/:path*', destination: `${apiUrl()}/api/v1/:path*` }]),
};

export default nextConfig;
