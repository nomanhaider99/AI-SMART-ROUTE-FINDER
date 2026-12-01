/** Spans for HTTP requests, graph cache lookups and algorithm runs. */
import {
  InMemorySpanExporter,
  SimpleSpanProcessor,
  type ReadableSpan,
} from '@opentelemetry/sdk-trace';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { CITY, cityGraph } from '../testing/fixtures';
import { createTestApp } from '../testing/test-app';
import { formatSpan, registerTracing, resolveTraceExporter, startTracing } from './tracing';

const exporter = new InMemorySpanExporter();
const stop = registerTracing('test-service', new SimpleSpanProcessor({ exporter }));

beforeEach(() => {
  exporter.reset();
});
afterAll(async () => {
  await stop();
});

const body = {
  start: { lat: CITY.a.lat, lng: CITY.a.lng },
  end: { lat: CITY.b.lat, lng: CITY.b.lng },
};
const named = (name: string): ReadableSpan[] =>
  exporter.getFinishedSpans().filter((span) => span.name === name);
const parentOf = (span: ReadableSpan | undefined) => span?.parentSpanContext?.spanId;

describe('request tracing', () => {
  it('links the cache lookup and every search to the request span', async () => {
    const { app } = createTestApp({ graph: () => Promise.resolve(cityGraph()) });
    await request(app).post('/api/v1/route/compare').send(body);

    const [http] = named('POST /api/v1/route/compare');
    expect(http?.attributes).toMatchObject({
      'http.route': '/api/v1/route/compare',
      'http.response.status_code': 200,
    });
    expect(http?.attributes['app.request_id']).toEqual(expect.any(String));
    const id = http?.spanContext().spanId;

    const [lookup] = named('graph.cache.lookup');
    expect(parentOf(lookup)).toBe(id);
    expect(lookup?.attributes['cache.hit']).toBe(false);

    const searches = exporter.getFinishedSpans().filter((s) => s.name.startsWith('search '));
    expect(searches.map((s) => s.name).sort()).toEqual([
      'search astar',
      'search bfs',
      'search dfs',
      'search greedy',
      'search ucs',
    ]);
    // The body parser does not break the link.
    for (const search of searches) {
      expect(parentOf(search)).toBe(id);
      expect(search.attributes['search.nodes_expanded']).toBeGreaterThan(0);
      expect(search.spanContext().traceId).toBe(http?.spanContext().traceId);
    }
  });

  it('keeps concurrent requests in separate traces', async () => {
    const { app } = createTestApp({ graph: () => Promise.resolve(cityGraph()) });
    await Promise.all(
      ['bfs', 'ucs', 'astar'].map((algorithm) =>
        request(app)
          .post('/api/v1/route')
          .send({ ...body, algorithm }),
      ),
    );
    const requests = named('POST /api/v1/route');
    expect(new Set(requests.map((s) => s.spanContext().traceId)).size).toBe(3);
    for (const search of exporter.getFinishedSpans().filter((s) => s.name.startsWith('search '))) {
      const parent = requests.find((r) => r.spanContext().spanId === parentOf(search));
      expect(parent?.spanContext().traceId).toBe(search.spanContext().traceId);
    }
  });

  it('continues an incoming trace and names unmatched paths without the path', async () => {
    const { app } = createTestApp();
    const traceId = '0af7651916cd43dd8448eb211c80319c';
    await request(app)
      .get('/api/v1/secret-looking-path-123')
      .set('traceparent', `00-${traceId}-b7ad6b7169203331-01`);
    const [span] = named('GET (unmatched)');
    expect(span?.spanContext().traceId).toBe(traceId);
    expect(parentOf(span)).toBe('b7ad6b7169203331');
  });

  it('marks server errors', async () => {
    const { app } = createTestApp({
      overrides: { getGraphBounds: () => Promise.reject(new Error('boom')) },
    });
    await request(app).get('/api/v1/graph/bounds');
    expect(named('GET /api/v1/graph/bounds')[0]?.status.code).toBe(2);
  });

  it('formats a span as one readable line', async () => {
    const { app } = createTestApp();
    await request(app).get('/api/v1/graph/bounds');
    const [span] = named('GET /api/v1/graph/bounds');
    if (!span) throw new Error('no span');
    expect(formatSpan(span)).toMatch(
      /^\[trace [0-9a-f]{8}\] GET \/api\/v1\/graph\/bounds [\d.]+ms span=[0-9a-f]{8}/,
    );
    expect(formatSpan(span)).not.toContain('\n');
  });
});

describe('exporter selection', () => {
  const endpoint = 'https://otlp.example/v1';
  it.each([
    [{ NODE_ENV: 'development' }, 'console'],
    [{ NODE_ENV: 'test' }, 'none'],
    [{ NODE_ENV: 'production' }, 'none'],
    [{ NODE_ENV: 'production', OTEL_EXPORTER_OTLP_ENDPOINT: endpoint }, 'otlp'],
    [{ NODE_ENV: 'development', OTEL_TRACES_EXPORTER: 'none' }, 'none'],
    [{ NODE_ENV: 'production', OTEL_TRACES_EXPORTER: 'console' }, 'console'],
  ] as const)('%o uses %s', (settings, expected) => {
    expect(resolveTraceExporter(settings)).toBe(expected);
  });

  it('does nothing when switched off', async () => {
    await expect(startTracing('x', 'none')()).resolves.toBeUndefined();
  });
});
