/**
 * Production build: bundles the API, the migration script and the Vercel entry into dist/. Our own
 * workspace packages (TypeScript source) are compiled into the bundle; packages
 * from npm stay external and are loaded from node_modules.
 */
import { rm } from 'node:fs/promises';
import { URL } from 'node:url';
import { build } from 'esbuild';

const outdir = new URL('dist/', import.meta.url);
await rm(outdir, { recursive: true, force: true });

/** Everything from npm is external; relative imports and @trf/* are bundled. */
const externalDependencies = {
  name: 'external-dependencies',
  setup(builder) {
    builder.onResolve({ filter: /^[^./]/ }, ({ path, kind }) =>
      kind === 'entry-point' || path.startsWith('@trf/') ? undefined : { path, external: true },
    );
  },
};

await build({
  absWorkingDir: import.meta.dirname,
  entryPoints: {
    server: 'src/server.ts',
    migrate: 'src/db/migrate.ts',
    vercel: 'src/vercel.ts',
  },
  outdir: 'dist',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  sourcemap: true,
  logLevel: 'info',
  plugins: [externalDependencies],
});
