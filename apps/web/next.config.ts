import { fileURLToPath } from 'node:url';
import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  // The repo's agent instructions live in the root CLAUDE.md; do not generate AGENTS.md.
  agentRules: false,
  turbopack: { root: fileURLToPath(new URL('../../', import.meta.url)) },
};

export default nextConfig;
