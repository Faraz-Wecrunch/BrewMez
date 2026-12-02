import type { ErrorRequestHandler, RequestHandler } from 'express';
import { ERROR_HTTP, type ErrorCode } from '@brewmez/shared';
import { logger } from '../logger.js';

export class ApiError extends Error {
  readonly status: number;

  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly fields?: Record<string, string[]>,
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = ERROR_HTTP[code];
  }
}

export const notFound: RequestHandler = (_req, _res, next) => {
  next(new ApiError('not_found', 'Not found'));
};

export const errorHandler: ErrorRequestHandler = (error, req, res, _next) => {
  if (error instanceof ApiError) {
    res.status(error.status).json({
      error: {
        code: error.code,
        message: error.message,
        ...(error.fields ? { fields: error.fields } : {}),
      },
    });
    return;
  }

  logger.error({ err: error, reqId: req.id }, 'unhandled error');
  res.status(500).json({
    error: { code: 'internal_error', message: 'Something went wrong' },
  });
};
