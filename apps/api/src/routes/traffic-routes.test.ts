import { apiErrorSchema, trafficResponseSchema } from '@trf/shared';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { cityGraph } from '../testing/fixtures';
import { createTestApp, karachi } from '../testing/test-app';

const setUp = () => createTestApp({ graph: () => Promise.resolve(cityGraph()) });
const EVERYTHING = '67.0,24.84,67.05,24.87';
const time = encodeURIComponent('2026-12-02T08:30:00+05:00');

async function traffic(query: string, testApp = setUp()) {
  const response = await request(testApp.app).get(`/api/v1/traffic?${query}`);
  expect(response.status).toBe(200);
  return trafficResponseSchema.parse(response.body);
}

describe('GET /api/v1/traffic', () => {
  it('returns every road in view with its congestion', async () => {
    const body = await traffic(`bbox=${EVERYTHING}&time=${time}`);
    expect(body).toMatchObject({ source: 'forecast', total: 8, truncated: false });
    expect(body.time).toBe(karachi('02T08:30').toISOString());
    const main = body.edges.find((edge) => edge.edgeId === 1);
    expect(main?.multiplier).toBeGreaterThanOrEqual(2.6);
    expect(['heavy', 'standstill']).toContain(main?.level);
    expect(main).toMatchObject({ roadType: 'primary', name: 'Main Road', closed: false });
    expect(main?.geometry).toHaveLength(2);
  });

  it('shows free roads at night, from live data by default', async () => {
    const body = await traffic(`bbox=${EVERYTHING}`);
    expect(body.source).toBe('live');
    expect(body.edges.filter((edge) => edge.level === 'free').length).toBeGreaterThan(5);
  });

  it('limits the response, keeping major roads first', async () => {
    const body = await traffic(`bbox=${EVERYTHING}&limit=4`);
    expect(body).toMatchObject({ total: 8, truncated: true });
    expect(body.edges.map((edge) => edge.roadType)).toEqual(new Array<string>(4).fill('primary'));
  });

  it('only returns roads overlapping the box', async () => {
    // A box around the northern corner of the back street.
    const body = await traffic('bbox=67.02,24.8605,67.025,24.863');
    expect(body.edges.map((edge) => edge.edgeId).sort()).toEqual([5, 6, 7, 8]);
    expect((await traffic('bbox=66.0,24.0,66.1,24.1')).total).toBe(0);
  });

  it('marks closures and slowdowns', async () => {
    const testApp = setUp();
    const cookie = await testApp.signUp('driver@example.com');
    for (const body of [
      { edgeId: 1, type: 'closure' },
      { edgeId: 5, type: 'accident', bothDirections: false },
    ]) {
      await request(testApp.app).post('/api/v1/incidents').set('cookie', cookie).send(body);
    }
    const { edges } = await traffic(`bbox=${EVERYTHING}`, testApp);
    const byId = new Map(edges.map((edge) => [edge.edgeId, edge]));
    expect(byId.get(1)?.closed).toBe(true);
    expect(byId.get(2)?.closed).toBe(true);
    expect(byId.get(3)?.closed).toBe(false);
    expect(byId.get(5)?.incidentMultiplier).toBe(2);
    expect(byId.get(6)?.incidentMultiplier).toBe(1);
  });

  it.each([
    '',
    'bbox=',
    'bbox=1,2,3',
    'bbox=67.05,24.84,67.0,24.87',
    'bbox=a,b,c,d',
    'bbox=67,,67.1,24.9',
    'bbox=67,24,200,95',
    `bbox=${EVERYTHING}&limit=0`,
    `bbox=${EVERYTHING}&limit=3001`,
    `bbox=${EVERYTHING}&limit=2.5`,
    `bbox=${EVERYTHING}&time=tomorrow`,
  ])('rejects "%s"', async (query) => {
    const response = await request(setUp().app).get(`/api/v1/traffic?${query}`);
    expect(response.status).toBe(400);
    expect(apiErrorSchema.parse(response.body).error.code).toBe('VALIDATION_ERROR');
  });
});
