import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['{apps,packages}/*/src/**/*.test.ts', 'scripts/**/*.test.ts'],
    exclude: ['**/node_modules/**'],
    environment: 'node',
    coverage: {
      provider: 'v8',
      include: ['packages/routing-core/src/**/*.ts'],
      exclude: ['**/*.test.ts', '**/*.test-util.ts'],
      thresholds: { statements: 90, branches: 90, functions: 90, lines: 90 },
    },
  },
});
