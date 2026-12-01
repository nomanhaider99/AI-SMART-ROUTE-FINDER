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
  const value =
    [process.env.API_URL, fromFile].find((candidate) => candidate) ?? 'http://localhost:4000';
  return new URL(value).origin;
}

const nextConfig: NextConfig = {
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
