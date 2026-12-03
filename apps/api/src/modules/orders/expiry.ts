import { logger } from '../../logger.js';
import { notifyBranch, notifyDevice } from '../../realtime/notify.js';
import { expirePendingOrders } from './repository.js';

const EXPIRY_INTERVAL_MS = 30_000;

/** Section 7.3: pending orders past expires_at become expired, then order.updated is published. */
export async function runOrderExpiry(): Promise<number> {
  const expired = await expirePendingOrders();
  if (expired.length > 0) {
    logger.info({ count: expired.length, orderIds: expired.map((row) => row.id) }, 'orders expired');
    for (const row of expired) {
      const data = { orderId: row.id, status: 'expired' };
      notifyBranch(row.branchId, 'order.updated', data);
      notifyDevice(row.deviceSessionId, 'order.updated', data);
    }
  }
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
