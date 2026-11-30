import { defineConfig } from 'drizzle-kit';

// Only used to generate SQL migrations; applying them is done by src/db/migrate.ts.
export default defineConfig({
  dialect: 'postgresql',
  schema: './src/db/schema.ts',
  out: './drizzle',
});
