/**
 * A span for every database query. Only the SQL text is recorded, never the
 * parameter values (which include password hashes and emails).
 *
 * Queries are traced where application code calls them: `pool.query`, and
 * `client.query` on a checked-out client (transactions). The pool's own internal
 * calls use callbacks and are passed through, so nothing is counted twice.
 */
import { SpanKind, SpanStatusCode } from '@opentelemetry/api';
import type pg from 'pg';
import { tracer } from './spans';

const MAX_STATEMENT_LENGTH = 1000;

type Callable = (...args: unknown[]) => unknown;

function statementOf(query: unknown): string {
  if (typeof query === 'string') return query;
  if (typeof query === 'object' && query !== null && 'text' in query) return String(query.text);
  return '';
}

function traced(run: Callable): Callable {
  return (...args) => {
    if (typeof args.at(-1) === 'function') return run(...args);
    const statement = statementOf(args[0]).trim();
    const operation = statement.split(/\s+/, 1)[0]?.toUpperCase() ?? 'QUERY';
    const span = tracer().startSpan(`db ${operation}`, {
      kind: SpanKind.CLIENT,
      attributes: {
        'db.system.name': 'postgresql',
        'db.operation.name': operation,
        'db.query.text': statement.slice(0, MAX_STATEMENT_LENGTH),
      },
    });
    const finish = (error?: unknown) => {
      if (error !== undefined) {
        span.setStatus({
          code: SpanStatusCode.ERROR,
          message: error instanceof Error ? error.message : 'query failed',
        });
      }
      span.end();
    };
    return (run(...args) as Promise<unknown>).then(
      (result) => {
        finish();
        return result;
      },
      (error: unknown) => {
        finish(error);
        throw error;
      },
    );
  };
}

export function instrumentPool(pool: pg.Pool): void {
  const target = pool as unknown as { query: Callable; connect: Callable };
  const query = target.query.bind(pool);
  target.query = traced(query);

  const wrapped = new WeakSet();
  const connect = target.connect.bind(pool);
  target.connect = (...args) => {
    if (args.length > 0) return connect(...args);
    return (connect() as Promise<pg.PoolClient>).then((client) => {
      if (!wrapped.has(client)) {
        wrapped.add(client);
        const clientTarget = client as unknown as { query: Callable };
        clientTarget.query = traced(clientTarget.query.bind(client));
      }
      return client;
    });
  };
}
