/**
 * Prepares a fresh `traffic_e2e` database (needs `docker compose up -d`), then
 * starts the real API against it.
 */
import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { hashPassword } from '../apps/api/src/auth/password';
import { databaseEnvSchema, loadEnv } from '../apps/api/src/config/load-env';
import { createDatabase } from '../apps/api/src/db/client';
import { trafficProfiles, users } from '../apps/api/src/db/schema';
import { saveRoadGraph } from '../scripts/lib/save-graph';
import { buildTrafficProfiles } from '../scripts/lib/traffic-profiles';
import { fixtureGraph } from './fixture';
import { API_PORT, E2E_ADMIN, E2E_DATABASE, e2eDatabaseUrl, WEB_URL } from './settings';

const developmentUrl = loadEnv(databaseEnvSchema).DATABASE_URL;
const testUrl = e2eDatabaseUrl(developmentUrl);

const admin = createDatabase(developmentUrl);
const existing = await admin.pool.query('select 1 from pg_database where datname = $1', [
  E2E_DATABASE,
]);
if (existing.rowCount === 0) await admin.pool.query(`create database ${E2E_DATABASE}`);
await admin.close();

const handle = createDatabase(testUrl);
// Safety net before dropping anything.
const current = await handle.pool.query<{ name: string }>('select current_database() as name');
if (current.rows[0]?.name !== E2E_DATABASE) throw new Error('Not the end-to-end database');
await handle.db.execute(sql`drop schema if exists public cascade`);
await handle.db.execute(sql`drop schema if exists drizzle cascade`);
await handle.db.execute(sql`create schema public`);
await migrate(handle.db, {
  migrationsFolder: fileURLToPath(new URL('../apps/api/drizzle', import.meta.url)),
});
await saveRoadGraph(handle.db, fixtureGraph(), true);
await handle.db.insert(trafficProfiles).values(buildTrafficProfiles());
await handle.db.insert(users).values({
  email: E2E_ADMIN.email,
  passwordHash: await hashPassword(E2E_ADMIN.password),
  role: 'admin',
});
await handle.close();

Object.assign(process.env, {
  DATABASE_URL: testUrl,
  DATABASE_URL_DIRECT: testUrl,
  NODE_ENV: 'test',
  PORT: String(API_PORT),
  LOG_LEVEL: 'warn',
  CORS_ORIGIN: WEB_URL,
  JWT_SECRET: 'end-to-end-tests-only-secret-0123456789',
  COOKIE_SECURE: 'true',
  GEOCODER_ENABLED: 'false',
  RATE_LIMIT_ENABLED: 'false',
  OTEL_TRACES_EXPORTER: 'none',
  TRAFFIC_TICK_MINUTES: '30',
});
await import('../apps/api/src/server');
