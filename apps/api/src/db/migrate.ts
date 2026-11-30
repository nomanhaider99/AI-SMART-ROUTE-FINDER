import { fileURLToPath } from 'node:url';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { databaseEnvSchema, loadEnv } from '../config/load-env';
import { createDatabase, type DatabaseHandle } from './client';

const CONNECT_ATTEMPTS = 15;

/** A freshly started container may need a few seconds before it accepts connections. */
async function waitForDatabase({ pool }: DatabaseHandle): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await pool.query('select 1');
      return;
    } catch (error) {
      if (attempt >= CONNECT_ATTEMPTS) throw error;
      console.log(`Waiting for the database (attempt ${attempt}/${CONNECT_ATTEMPTS})...`);
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
  }
}

const env = loadEnv(databaseEnvSchema);
const handle = createDatabase(env.DATABASE_URL_DIRECT ?? env.DATABASE_URL);

try {
  await waitForDatabase(handle);
  await migrate(handle.db, {
    migrationsFolder: fileURLToPath(new URL('../../drizzle', import.meta.url)),
  });
  console.log('Migrations applied.');
} catch (error) {
  console.error('Migration failed:', error);
  process.exitCode = 1;
} finally {
  await handle.close();
}
