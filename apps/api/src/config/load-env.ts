import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

/**
 * The folder holding the workspace's package.json. Found by walking up, because
 * this code runs both from src/ and from the bundled dist/.
 */
function findRepoRoot(from: string): string {
  for (let folder = from; ; folder = dirname(folder)) {
    const manifest = join(folder, 'package.json');
    if (existsSync(manifest) && readFileSync(manifest, 'utf8').includes('"workspaces"')) {
      return folder + sep;
    }
    if (dirname(folder) === folder) throw new Error('Cannot find the repository root');
  }
}

export const REPO_ROOT = findRepoRoot(dirname(fileURLToPath(import.meta.url)));

/**
 * Reads the repo-root `.env` (if present; real environment variables win) and
 * validates the result against `schema`. Empty values count as unset.
 */
export function loadEnv<Schema extends z.ZodType>(schema: Schema): z.output<Schema> {
  const envFile = `${REPO_ROOT}.env`;
  if (existsSync(envFile)) process.loadEnvFile(envFile);
  return parseEnv(schema, process.env);
}

export function parseEnv<Schema extends z.ZodType>(
  schema: Schema,
  source: Record<string, string | undefined>,
): z.output<Schema> {
  const values = Object.fromEntries(Object.entries(source).filter(([, value]) => value !== ''));
  const result = schema.safeParse(values);
  if (!result.success) {
    // Report variable names and reasons only, never values (they may be secrets).
    const details = result.error.issues
      .map((issue) => `  ${issue.path.join('.')}: ${issue.message}`)
      .join('\n');
    throw new Error(`Invalid environment. Check .env against .env.example:\n${details}`);
  }
  return result.data;
}

const postgresUrl = z.url({ protocol: /^postgres(ql)?$/ });

export const databaseEnvSchema = z.object({
  DATABASE_URL: postgresUrl,
  DATABASE_URL_DIRECT: postgresUrl.optional(),
});
