import * as Sentry from '@sentry/node';
import { app } from './app.js';
import { config } from './config.js';
import { pool } from './db/pool.js';
import { logger } from './logger.js';
import { startOrderExpiryJob } from './modules/orders/expiry.js';

// Error tracking is optional (12.2): without a DSN, capture calls are no-ops.
if (config.sentryDsn) {
  Sentry.init({ dsn: config.sentryDsn, environment: config.nodeEnv, tracesSampleRate: 0 });
}

const server = app.listen(config.port, () => {
  logger.info({ port: config.port, env: config.nodeEnv }, 'api listening');
});

const stopOrderExpiry = startOrderExpiryJob();

let shuttingDown = false;

function shutdown(signal: string): void {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, 'shutting down');

  stopOrderExpiry();
  const force = setTimeout(() => process.exit(1), 10_000);
  force.unref();

  server.close((error) => {
    if (error) {
      logger.error({ err: error }, 'server close failed');
      process.exit(1);
    }
    void pool.end().finally(() => process.exit(0));
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
