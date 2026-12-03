import { logger } from '../../logger.js';
import { expirePendingOrders } from './repository.js';

const EXPIRY_INTERVAL_MS = 30_000;

/** Section 7.3: pending orders past expires_at become expired. */
export async function runOrderExpiry(): Promise<number> {
  const expired = await expirePendingOrders();
  if (expired.length > 0) {
    logger.info({ count: expired.length, orderIds: expired.map((row) => row.id) }, 'orders expired');
  }
  // order.updated is published here once the SSE hub lands in chunk 7.
  return expired.length;
}

export function startOrderExpiryJob(): () => void {
  const timer = setInterval(() => {
    void runOrderExpiry().catch((error: unknown) => {
      logger.error({ err: error }, 'order expiry job failed');
    });
  }, EXPIRY_INTERVAL_MS);
  timer.unref();
  return () => clearInterval(timer);
}
