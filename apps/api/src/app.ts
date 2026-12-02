import express from 'express';
import type { Request } from 'express';
import { pinoHttp } from 'pino-http';
import { config } from './config.js';
import { pool } from './db/pool.js';
import { logger } from './logger.js';
import { errorHandler, notFound } from './middleware/error.js';
import { requestId } from './middleware/request-id.js';

export const app = express();
app.disable('x-powered-by');
app.set('trust proxy', config.trustProxy);

app.use(requestId);
app.use(
  pinoHttp({
    logger,
    genReqId: (req) => (req as Request).id,
  }),
);

app.get('/healthz', async (req, res) => {
  try {
    await pool.query('select 1');
    res.json({ data: { status: 'ok' } });
  } catch (error) {
    logger.error({ err: error, reqId: req.id }, 'health check failed');
    res.status(503).json({
      error: { code: 'internal_error', message: 'Database unavailable' },
    });
  }
});

app.use(notFound);
app.use(errorHandler);
