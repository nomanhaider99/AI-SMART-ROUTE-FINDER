/** Seeds hourly traffic profiles and the admin user. Safe to run more than once. */
import { hashPassword } from '@trf/api/auth';
import { databaseEnvSchema, loadEnv } from '@trf/api/config';
import { createDatabase, trafficProfiles, users, type Database } from '@trf/api/db';
import { eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { buildTrafficProfiles } from './lib/traffic-profiles';

const seedEnvSchema = databaseEnvSchema.extend({
  ADMIN_EMAIL: z.string().trim().toLowerCase().pipe(z.email()),
  ADMIN_PASSWORD: z
    .string('set a password of at least 12 characters in .env')
    .min(12, 'must be at least 12 characters')
    .max(128, 'must be at most 128 characters'),
});

async function seedTrafficProfiles(db: Database): Promise<void> {
  const rows = buildTrafficProfiles();
  await db
    .insert(trafficProfiles)
    .values(rows)
    .onConflictDoUpdate({
      target: [trafficProfiles.roadType, trafficProfiles.hourOfDay],
      set: { multiplier: sql`excluded.multiplier` },
    });
  console.log(`Traffic profiles: ${rows.length} rows up to date.`);
}

/** Creates the admin if missing. An existing account is never modified. */
async function seedAdmin(db: Database, email: string, password: string): Promise<void> {
  const created = await db
    .insert(users)
    .values({ email, passwordHash: await hashPassword(password), role: 'admin' })
    .onConflictDoNothing({ target: users.email })
    .returning({ id: users.id });

  if (created.length > 0) {
    console.log('Admin user: created.');
    return;
  }

  const [existing] = await db
    .select({ role: users.role })
    .from(users)
    .where(eq(users.email, email));
  if (existing?.role !== 'admin') {
    throw new Error('ADMIN_EMAIL belongs to a non-admin account; choose another email.');
  }
  console.log('Admin user: already exists (password left unchanged).');
}

async function main(): Promise<void> {
  const env = loadEnv(seedEnvSchema);
  const database = createDatabase(env.DATABASE_URL);
  try {
    await seedTrafficProfiles(database.db);
    await seedAdmin(database.db, env.ADMIN_EMAIL, env.ADMIN_PASSWORD);
  } finally {
    await database.close();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
