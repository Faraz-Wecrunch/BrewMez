import { createHash, randomBytes } from 'node:crypto';
import type { CookieOptions } from 'express';
import { config } from '../../config.js';

export const SESSION_COOKIE = 'ss';
export const SESSION_LIFETIME_MS = 14 * 24 * 60 * 60 * 1000;

export function newSessionToken(): string {
  return randomBytes(32).toString('base64url');
}

export function hashSessionToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function hashIp(ip: string, secret: string): string {
  return createHash('sha256').update(ip).update(secret).digest('hex');
}

/** Secure whenever the public site is https; dev runs plain http on localhost. */
export function sessionCookieOptions(): CookieOptions {
  return {
    httpOnly: true,
    secure: config.publicBaseUrl.startsWith('https://'),
    sameSite: 'lax',
    path: '/',
    maxAge: SESSION_LIFETIME_MS,
  };
}
