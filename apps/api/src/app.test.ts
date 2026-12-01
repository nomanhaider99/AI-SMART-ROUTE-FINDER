import { apiErrorSchema, graphBoundsResponseSchema, healthResponseSchema } from '@trf/shared';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import type { AppDependencies } from './app';
import { createTestApp } from './testing/test-app';

const bounds = {
  nodeCount: 2,
  edgeCount: 2,
  bounds: { minLat: 24.8, minLng: 67, maxLat: 24.9, maxLng: 67.1 },
};

const build = (overrides: Partial<AppDependencies> = {}) =>
  createTestApp({ overrides: { getGraphBounds: () => Promise.resolve(bounds), ...overrides } }).app;

describe('GET /api/v1/health', () => {
  it('returns 200 when the database answers and the graph is loaded', async () => {
    const app = build();
    await request(app).get('/api/v1/graph/nearest?lat=24.85&lng=67');
    const response = await request(app).get('/api/v1/health');
    expect(response.status).toBe(200);
    expect(healthResponseSchema.parse(response.body)).toMatchObject({ status: 'ok', db: 'up' });
  });

  it('returns 503 when the database is down', async () => {
    const app = build({ pingDatabase: () => Promise.reject(new Error('down')) });
    const response = await request(app).get('/api/v1/health');
    expect(response.status).toBe(503);
    expect(healthResponseSchema.parse(response.body)).toMatchObject({
      status: 'degraded',
      db: 'down',
    });
  });
});

describe('GET /api/v1/graph/bounds', () => {
  it('returns counts and bounds', async () => {
    const response = await request(build()).get('/api/v1/graph/bounds');
    expect(response.status).toBe(200);
    expect(graphBoundsResponseSchema.parse(response.body)).toEqual(bounds);
  });

  it('hides internal error details', async () => {
    const app = build({
      getGraphBounds: () => Promise.reject(new Error('password=hunter2 leaked')),
    });
    const response = await request(app).get('/api/v1/graph/bounds');
    expect(response.status).toBe(500);
    expect(apiErrorSchema.parse(response.body).error.code).toBe('INTERNAL_ERROR');
    expect(response.text).not.toContain('hunter2');
  });
});

describe('cross-cutting behaviour', () => {
  it('uses the standard error shape for unknown routes', async () => {
    const response = await request(build()).get('/api/v1/nope');
    expect(response.status).toBe(404);
    expect(apiErrorSchema.parse(response.body).error.code).toBe('NOT_FOUND');
  });

  it('rejects malformed JSON with 400', async () => {
    const response = await request(build())
      .post('/api/v1/health')
      .set('content-type', 'application/json')
      .send('{nope');
    expect(response.status).toBe(400);
    expect(apiErrorSchema.parse(response.body).error.code).toBe('BAD_REQUEST');
  });

  it('rejects oversized bodies with 413', async () => {
    const response = await request(build())
      .post('/api/v1/health')
      .send({ blob: 'x'.repeat(20_000) });
    expect(response.status).toBe(413);
    expect(apiErrorSchema.parse(response.body).error.code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('sets security headers and a request id', async () => {
    const response = await request(build()).get('/api/v1/health');
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.headers['x-powered-by']).toBeUndefined();
    expect(response.headers['x-request-id']).toBeTruthy();
  });

  it('only allows listed CORS origins', async () => {
    const allowed = await request(build())
      .get('/api/v1/health')
      .set('origin', 'http://localhost:3000');
    expect(allowed.headers['access-control-allow-origin']).toBe('http://localhost:3000');

    const denied = await request(build())
      .get('/api/v1/health')
      .set('origin', 'https://evil.example');
    expect(denied.headers['access-control-allow-origin']).toBeUndefined();
  });
});
