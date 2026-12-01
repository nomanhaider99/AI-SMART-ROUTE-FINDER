import { context, propagation, SpanKind, SpanStatusCode, trace } from '@opentelemetry/api';
import type { RequestHandler } from 'express';
import { tracer } from './spans';

/**
 * Two steps, because Express's body parser loses the async context:
 *
 * 1. `begin` (first middleware) starts the request's span and ends it when the
 *    response is sent, continuing an incoming `traceparent` if there is one.
 * 2. `activate` (after the body parsers) makes that span the parent of everything
 *    the route handler does.
 */
export function httpTracing(): {
  begin: RequestHandler;
  activate: RequestHandler;
  /** Use where a router is mounted: Express forgets the base path after an error. */
  rememberMount: RequestHandler;
} {
  return {
    rememberMount: (req, res, next) => {
      res.locals.routeBase = req.baseUrl;
      next();
    },
    begin: (req, res, next) => {
      const parent = propagation.extract(context.active(), req.headers);
      const span = tracer().startSpan(
        req.method,
        {
          kind: SpanKind.SERVER,
          attributes: { 'http.request.method': req.method, 'url.path': req.path },
        },
        parent,
      );
      res.locals.traceContext = trace.setSpan(parent, span);
      res.locals.traceId = span.spanContext().traceId;

      let ended = false;
      const end = () => {
        if (ended) return;
        ended = true;
        // The route pattern, not the raw path, keeps span names few and useful.
        const route: unknown = req.route;
        const pattern =
          typeof route === 'object' && route !== null && 'path' in route
            ? `${String(res.locals.routeBase ?? req.baseUrl)}${String(route.path)}`.replace(
                /\/$/,
                '',
              )
            : undefined;
        span.updateName(`${req.method} ${pattern ?? '(unmatched)'}`);
        if (pattern) span.setAttribute('http.route', pattern);
        span.setAttribute('http.response.status_code', res.statusCode);
        const requestId = res.getHeader('x-request-id');
        if (typeof requestId === 'string') span.setAttribute('app.request_id', requestId);
        if (res.statusCode >= 500) span.setStatus({ code: SpanStatusCode.ERROR });
        span.end();
      };
      res.once('finish', end);
      res.once('close', end);
      next();
    },
    activate: (_req, res, next) => {
      context.with(res.locals.traceContext as ReturnType<typeof context.active>, next);
    },
  };
}
