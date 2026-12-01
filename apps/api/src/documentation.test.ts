/** The documentation must match the code: API description and environment variables. */
import { readdirSync, readFileSync } from 'node:fs';
import { apiErrorSchema } from '@trf/shared';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { buildOpenApi, OPERATIONS } from '../../../scripts/lib/openapi';
import { API_ENV_NAMES } from './config/api-env';
import { createTestApp } from './testing/test-app';

const root = new URL('../../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8').replaceAll('\r\n', '\n');

describe('docs/openapi.json', () => {
  it('is up to date (run `npm run openapi` if this fails)', () => {
    expect(JSON.parse(read('docs/openapi.json'))).toEqual(
      JSON.parse(JSON.stringify(buildOpenApi())),
    );
  });

  it.each(OPERATIONS.map((o) => [o.method, o.path, o] as const))(
    '%s %s exists in the API and enforces its documented access',
    async (method, path, operation) => {
      const { app } = createTestApp();
      const response = await request(app)[method](`/api/v1${path.replace('{id}', '1')}`);
      const error = apiErrorSchema.safeParse(response.body);
      // The router's own 404 means there is no such route.
      expect(error.success ? error.data.error.message : '').not.toMatch(/^No route for/);
      if (operation.access) expect(response.status).toBe(401);
      else if (path !== '/auth/me') expect(response.status).not.toBe(401);
    },
  );

  it('describes every route the code registers', () => {
    const folder = new URL('apps/api/src/', root);
    const sources = [
      readFileSync(new URL('app.ts', folder), 'utf8'),
      ...readdirSync(new URL('routes/', folder))
        .filter((name) => name.endsWith('.ts') && !name.includes('.test.'))
        .map((name) => readFileSync(new URL(`routes/${name}`, folder), 'utf8')),
    ];
    const registered = sources.flatMap(
      (source) => source.match(/\b(?:router|api)\.(?:get|post|put|patch|delete)\(\s*'/g) ?? [],
    );
    expect(OPERATIONS).toHaveLength(registered.length);
  });
});

describe('environment documentation', () => {
  /** Read by the importer, the seed, docker compose, the web app or the OTLP exporter. */
  const OTHERS = [
    'DATABASE_URL',
    'DATABASE_URL_DIRECT',
    'POSTGRES_USER',
    'POSTGRES_PASSWORD',
    'POSTGRES_DB',
    'POSTGRES_PORT',
    'OSM_BBOX',
    'OVERPASS_URL',
    'ADMIN_EMAIL',
    'ADMIN_PASSWORD',
    'API_URL',
    'CLIENT_IP_HEADER',
    'OTEL_EXPORTER_OTLP_HEADERS',
  ];
  const names = [...new Set([...API_ENV_NAMES, ...OTHERS])];

  it('lists every variable in .env.example', () => {
    const example = read('.env.example');
    // PORT is set by hosting platforms, not by hand.
    const missing = names.filter(
      (name) => name !== 'PORT' && !new RegExp(`^${name}=`, 'm').test(example),
    );
    expect(missing).toEqual([]);
  });

  it('explains every variable in docs/DEPLOYMENT.md', () => {
    const guide = read('docs/DEPLOYMENT.md');
    expect(names.filter((name) => !guide.includes(`\`${name}\``))).toEqual([]);
  });

  it('puts no real secret in .env.example', () => {
    const example = read('.env.example');
    for (const name of [
      'JWT_SECRET',
      'PROXY_SECRET',
      'ADMIN_PASSWORD',
      'OTEL_EXPORTER_OTLP_HEADERS',
    ]) {
      expect(example).toMatch(new RegExp(`^${name}=$`, 'm'));
    }
  });
});

describe('docs/REPORT.md', () => {
  it('reproduces the section 1A table of PLAN.md exactly', () => {
    const table = (text: string) =>
      text.split('\n').filter((line) => /^\| \*\*[^|]+\*\* \|/.test(line));
    const plan = read('PLAN.md');
    const expected = table(plan.slice(plan.indexOf('## 1A.'), plan.indexOf('## 2.')));
    expect(expected).toHaveLength(8);
    const report = read('docs/REPORT.md');
    for (const row of expected) expect(report).toContain(row);
  });

  it('reproduces the PEAS list, properties and consistency conditions', () => {
    const plan = read('PLAN.md');
    const section = plan.slice(plan.indexOf('## 1A.'), plan.indexOf('## 2.'));
    const report = read('docs/REPORT.md');
    for (const line of section
      .split('\n')
      .filter((l) => l.startsWith('- ') || l.startsWith('**Properties'))) {
      expect(report).toContain(line);
    }
  });
});
