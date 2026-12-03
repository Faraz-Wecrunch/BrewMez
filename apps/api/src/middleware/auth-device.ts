import type { RequestHandler } from 'express';
import { takeDeviceRequest } from '../modules/customer/device-limit.js';
import type { DeviceSessionRow } from '../modules/customer/repository.js';
import { findSessionByTokenHash, touchDeviceSession } from '../modules/customer/repository.js';
import { DEVICE_COOKIE, hashDeviceToken } from '../modules/customer/session.js';
import { ApiError } from './error.js';

export const SESSION_EXPIRED_MESSAGE =
  'This table session ended, please scan the QR code on your table again';

declare global {
  namespace Express {
    interface Request {
      device?: DeviceSessionRow;
    }
  }
}

/**
 * Section 7.1: every /api/c call except session loads the device from the ds cookie.
 * Idle expiry slides towards the hard expiry, written at most once a minute.
 */
export const authenticateDevice: RequestHandler = async (req, res, next) => {
  try {
    const token: unknown = req.cookies?.[DEVICE_COOKIE];
    if (typeof token !== 'string' || token.length === 0) {
      throw new ApiError('unauthorized', 'Scan the QR code on your table to start');
    }

    const record = await findSessionByTokenHash(hashDeviceToken(token));
    const now = Date.now();
    if (
      !record ||
      record.idleExpiresAt.getTime() <= now ||
      record.hardExpiresAt.getTime() <= now
    ) {
      throw new ApiError('session_expired', SESSION_EXPIRED_MESSAGE);
    }

    const limit = takeDeviceRequest(record.sessionId, now);
    if (!limit.allowed) {
      res.setHeader('Retry-After', String(limit.retryAfterSeconds));
      throw new ApiError('rate_limited', 'Too many requests, please wait a moment');
    }

    if (now - record.lastSeenAt.getTime() >= 60_000) {
      const idle = Math.min(
        now + record.deviceIdleExpiryMin * 60_000,
        record.hardExpiresAt.getTime(),
      );
      await touchDeviceSession(record.sessionId, new Date(idle));
      record.lastSeenAt = new Date(now);
    }

    req.device = record;
    next();
  } catch (error) {
    next(error);
  }
};
