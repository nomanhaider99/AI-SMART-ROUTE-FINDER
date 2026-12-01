import { describe, expect, it } from 'vitest';
import { apiEnvSchema } from './api-env';
import { parseEnv } from './load-env';

const DATABASE_URL = 'postgres://user:pass@127.0.0.1:5432/db';
const JWT_SECRET = 'x'.repeat(40);

describe('API environment', () => {
  it('applies defaults', () => {
    const env = parseEnv(apiEnvSchema, { DATABASE_URL, JWT_SECRET, DATABASE_URL_DIRECT: '' });
    expect(env.API_PORT).toBe(4000);
    expect(env.CORS_ORIGIN).toEqual(['http://localhost:3000']);
    expect(env.DATABASE_URL_DIRECT).toBeUndefined();
  });

  it('splits a comma-separated CORS allowlist', () => {
    const env = parseEnv(apiEnvSchema, {
      DATABASE_URL,
      JWT_SECRET,
      CORS_ORIGIN: 'https://a.example, https://b.example',
    });
    expect(env.CORS_ORIGIN).toEqual(['https://a.example', 'https://b.example']);
  });

  it('rejects a wildcard CORS origin', () => {
    expect(() => parseEnv(apiEnvSchema, { DATABASE_URL, JWT_SECRET, CORS_ORIGIN: '*' })).toThrow(
      /CORS_ORIGIN/,
    );
  });

  it.each([undefined, 'too-short'])('requires a long JWT secret, not %s', (value) => {
    expect(() => parseEnv(apiEnvSchema, { DATABASE_URL, JWT_SECRET: value })).toThrow(/JWT_SECRET/);
  });

  it('sends cookies securely by default and insists on it in production', () => {
    expect(parseEnv(apiEnvSchema, { DATABASE_URL, JWT_SECRET }).COOKIE_SECURE).toBe(true);
    const insecure = { DATABASE_URL, JWT_SECRET, COOKIE_SECURE: 'false' };
    expect(parseEnv(apiEnvSchema, insecure).COOKIE_SECURE).toBe(false);
    expect(() => parseEnv(apiEnvSchema, { ...insecure, NODE_ENV: 'production' })).toThrow(
      /COOKIE_SECURE/,
    );
  });

  it('keeps rate limiting on in production', () => {
    const off = { DATABASE_URL, JWT_SECRET, RATE_LIMIT_ENABLED: 'false' };
    expect(parseEnv(apiEnvSchema, off).RATE_LIMIT_ENABLED).toBe(false);
    expect(() => parseEnv(apiEnvSchema, { ...off, NODE_ENV: 'production' })).toThrow(
      /RATE_LIMIT_ENABLED/,
    );
  });

  it('names the bad variable without printing its value', () => {
    let message = '';
    try {
      parseEnv(apiEnvSchema, { DATABASE_URL: 'mysql://root:hunter2@host/db' });
    } catch (error) {
      message = String(error);
    }
    expect(message).toContain('DATABASE_URL');
    expect(message).not.toContain('hunter2');
  });
});
