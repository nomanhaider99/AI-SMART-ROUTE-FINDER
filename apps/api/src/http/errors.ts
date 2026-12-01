import type { ApiError } from '@trf/shared';
import type { ErrorRequestHandler, RequestHandler } from 'express';
import { z, ZodError } from 'zod';
// Declares req.log, also when this file is checked from another package.
import type {} from 'pino-http';

/** An expected failure whose message is safe to show to the client. */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

const body = (code: string, message: string): ApiError => ({ error: { code, message } });

/** Errors raised by express.json() carry a `type` and a 4xx `status`. */
const bodyParserErrorSchema = z.object({
  type: z.string(),
  status: z.number().int().min(400).max(499),
});

export const notFoundHandler: RequestHandler = (req, res) => {
  res.status(404).json(body('NOT_FOUND', `No route for ${req.method} ${req.path}`));
};

export const errorHandler: ErrorRequestHandler = (error: unknown, req, res, next) => {
  if (res.headersSent) {
    next(error);
    return;
  }

  if (error instanceof HttpError) {
    res.status(error.status).json(body(error.code, error.message));
    return;
  }

  if (error instanceof ZodError) {
    const message = error.issues
      .map((issue) => `${issue.path.join('.') || 'input'}: ${issue.message}`)
      .join('; ');
    res.status(400).json(body('VALIDATION_ERROR', message));
    return;
  }

  const parserError = bodyParserErrorSchema.safeParse(error);
  if (parserError.success) {
    const { status, type } = parserError.data;
    const [code, message] =
      type === 'entity.too.large'
        ? ['PAYLOAD_TOO_LARGE', 'Request body is too large']
        : ['BAD_REQUEST', 'Request body could not be read'];
    res.status(status).json(body(code, message));
    return;
  }

  // Unexpected: log the details, but never send them to the client.
  req.log.error({ err: error }, 'Unhandled error');
  res.status(500).json(body('INTERNAL_ERROR', 'Something went wrong'));
};
