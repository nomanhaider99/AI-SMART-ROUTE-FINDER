import { describe, expect, it } from 'vitest';
import { apiEnvSchema } from './api-env';
import { parseEnv } from './load-env';

const DATABASE_URL = 'postgres://user:pass@127.0.0.1:5432/db';

describe('API environment', () => {
  it('applies defaults', () => {
    const env = parseEnv(apiEnvSchema, { DATABASE_URL, DATABASE_URL_DIRECT: '' });
    expect(env.API_PORT).toBe(4000);
    expect(env.CORS_ORIGIN).toEqual(['http://localhost:3000']);
    expect(env.DATABASE_URL_DIRECT).toBeUndefined();
  });

  it('splits a comma-separated CORS allowlist', () => {
    const env = parseEnv(apiEnvSchema, {
      DATABASE_URL,
      CORS_ORIGIN: 'https://a.example, https://b.example',
    });
    expect(env.CORS_ORIGIN).toEqual(['https://a.example', 'https://b.example']);
  });

  it('rejects a wildcard CORS origin', () => {
    expect(() => parseEnv(apiEnvSchema, { DATABASE_URL, CORS_ORIGIN: '*' })).toThrow(/CORS_ORIGIN/);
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
