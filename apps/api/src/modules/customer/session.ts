import type { CookieOptions } from 'express';
import { createHash, randomBytes } from 'node:crypto';
import { config } from '../../config.js';

/** Section 7.1: the customer cookie never reaches staff or admin routes. */
export const DEVICE_COOKIE = 'ds';

export function newDeviceToken(): string {
  return randomBytes(32).toString('base64url');
}

export function hashDeviceToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function deviceCookieOptions(): CookieOptions {
  return {
    httpOnly: true,
    secure: config.publicBaseUrl.startsWith('https://'),
    sameSite: 'lax',
    path: '/api/c',
  };
}

/** Only used for the floor "New device" badge (chunk 7); best effort from the user agent. */
export function deviceLabelFromUserAgent(userAgent: string | undefined): string {
  const value = userAgent ?? '';
  if (/ipad|tablet/i.test(value)) return 'Tablet';
  if (/iphone|android.*mobile|mobile/i.test(value)) return 'Phone';
  return 'Device';
}
