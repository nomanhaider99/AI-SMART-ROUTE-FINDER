import { defineConfig } from 'vitest/config';

/** Tests that need a running Postgres (docker compose up -d). */
export default defineConfig({
  test: {
    include: ['apps/*/src/**/*.itest.ts'],
    environment: 'node',
    fileParallelism: false,
  },
});
