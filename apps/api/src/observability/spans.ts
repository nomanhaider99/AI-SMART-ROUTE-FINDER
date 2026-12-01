/**
 * Small helpers over the OpenTelemetry API. Without a registered SDK (tests, or
 * OTEL_TRACES_EXPORTER=none) every call is a cheap no-op.
 */
import { SpanStatusCode, trace, type Attributes, type Span } from '@opentelemetry/api';

export const tracer = () => trace.getTracer('route-finder-api');

function fail(span: Span, error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  span.recordException(error instanceof Error ? error : message);
  span.setStatus({ code: SpanStatusCode.ERROR, message });
}

/** Runs an async operation inside a child span of whatever is active. */
export function withSpan<T>(
  name: string,
  attributes: Attributes,
  operation: (span: Span) => Promise<T>,
): Promise<T> {
  return tracer().startActiveSpan(name, { attributes }, async (span) => {
    try {
      return await operation(span);
    } catch (error) {
      fail(span, error);
      throw error;
    } finally {
      span.end();
    }
  });
}

/** The same for synchronous work, such as a search. */
export function withSpanSync<T>(
  name: string,
  attributes: Attributes,
  operation: (span: Span) => T,
): T {
  return tracer().startActiveSpan(name, { attributes }, (span) => {
    try {
      return operation(span);
    } catch (error) {
      fail(span, error);
      throw error;
    } finally {
      span.end();
    }
  });
}
