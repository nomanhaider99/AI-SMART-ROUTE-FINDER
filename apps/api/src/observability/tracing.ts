/**
 * Turns tracing on. Spans are created by hand (HTTP request, graph cache lookup,
 * algorithm run, database query), so nothing depends on patching modules while
 * they load.
 *
 * - console: one readable line per span (the default in development)
 * - otlp: sent to OTEL_EXPORTER_OTLP_ENDPOINT, with OTEL_EXPORTER_OTLP_HEADERS
 *   for authentication (both read by the exporter itself)
 * - none: off
 */
import { context, propagation, trace } from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks';
import {
  ExportResultCode,
  hrTimeToMilliseconds,
  W3CTraceContextPropagator,
} from '@opentelemetry/core';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { resourceFromAttributes } from '@opentelemetry/resources';
import {
  BatchSpanProcessor,
  SimpleSpanProcessor,
  TracerProvider,
  type ReadableSpan,
  type SpanExporter,
  type SpanProcessor,
} from '@opentelemetry/sdk-trace';
import { ATTR_SERVICE_NAME } from '@opentelemetry/semantic-conventions';

export type TraceExporterKind = 'console' | 'otlp' | 'none';

export interface TraceSettings {
  NODE_ENV: 'development' | 'test' | 'production';
  OTEL_TRACES_EXPORTER?: TraceExporterKind | undefined;
  OTEL_EXPORTER_OTLP_ENDPOINT?: string | undefined;
}

/** An explicit setting wins; otherwise: console in development, OTLP if configured. */
export function resolveTraceExporter(settings: TraceSettings): TraceExporterKind {
  if (settings.OTEL_TRACES_EXPORTER) return settings.OTEL_TRACES_EXPORTER;
  if (settings.OTEL_EXPORTER_OTLP_ENDPOINT) return 'otlp';
  return settings.NODE_ENV === 'development' ? 'console' : 'none';
}

/** One line per span, e.g. `[trace 1a2b3c4d] search astar 12.3ms (child of 5e6f7a8b)`. */
export function formatSpan(span: ReadableSpan): string {
  const { traceId, spanId } = span.spanContext();
  const details = Object.entries(span.attributes)
    .filter(([key]) => key !== 'db.query.text')
    .map(([key, value]) => `${key}=${String(value)}`)
    .join(' ');
  const parent = span.parentSpanContext?.spanId;
  return [
    `[trace ${traceId.slice(0, 8)}]`,
    span.name,
    `${hrTimeToMilliseconds(span.duration).toFixed(1)}ms`,
    `span=${spanId.slice(0, 8)}${parent ? ` parent=${parent.slice(0, 8)}` : ''}`,
    details,
  ]
    .filter(Boolean)
    .join(' ');
}

class LineSpanExporter implements SpanExporter {
  export(spans: ReadableSpan[], done: Parameters<SpanExporter['export']>[1]): void {
    for (const span of spans) console.log(formatSpan(span));
    done({ code: ExportResultCode.SUCCESS });
  }

  shutdown(): Promise<void> {
    return Promise.resolve();
  }
}

/** Registers a tracer provider. Returns a function that flushes and stops it. */
export function registerTracing(
  serviceName: string,
  processor: SpanProcessor,
): () => Promise<void> {
  const provider = new TracerProvider({
    resource: resourceFromAttributes({ [ATTR_SERVICE_NAME]: serviceName }),
    spanProcessors: [processor],
  });
  context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
  propagation.setGlobalPropagator(new W3CTraceContextPropagator());
  trace.setGlobalTracerProvider(provider);
  return () => provider.shutdown();
}

export function startTracing(serviceName: string, kind: TraceExporterKind): () => Promise<void> {
  if (kind === 'none') return () => Promise.resolve();
  return registerTracing(
    serviceName,
    kind === 'console'
      ? new SimpleSpanProcessor({ exporter: new LineSpanExporter() })
      : new BatchSpanProcessor({ exporter: new OTLPTraceExporter() }),
  );
}
