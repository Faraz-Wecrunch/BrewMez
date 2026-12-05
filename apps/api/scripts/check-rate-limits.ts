/**
 * Section 11.11: verifies every rate limiter with a script. The API tests already prove the
 * HTTP 429 + Retry-After path; this checks the limiter maths directly, with no server or database.
 */
import assert from 'node:assert/strict';
import { checkLoginRate, resetLoginRateLimiter } from '../src/modules/auth/login-limiter.js';
import {
  checkOrderLimit,
  recordOrderCreated,
  resetDeviceLimits,
  takeDeviceRequest,
} from '../src/modules/customer/device-limit.js';
import {
  checkSessionRate,
  noteBranchSessionCreated,
  resetSessionRateLimiter,
} from '../src/modules/customer/session-limiter.js';

const now = Date.now();

function retryAfter(result: { allowed: boolean; retryAfterSeconds?: number }, label: string): void {
  assert.equal(result.allowed, false, `${label} should be limited`);
  assert.ok((result.retryAfterSeconds ?? 0) > 0, `${label} should return Retry-After`);
}

function allowed(result: { allowed: boolean }, label: string): void {
  assert.ok(result.allowed, `${label} should be allowed`);
}

resetLoginRateLimiter();
for (let attempt = 1; attempt <= 20; attempt += 1) {
  allowed(checkLoginRate('203.0.113.7', now), `login attempt ${attempt}`);
}
retryAfter(checkLoginRate('203.0.113.7', now), 'login attempt 21');
allowed(checkLoginRate('203.0.113.8', now), 'login from another IP');
console.log('login: 20 per 15 minutes per IP, then 429 with Retry-After');

resetSessionRateLimiter();
for (let attempt = 1; attempt <= 10; attempt += 1) {
  allowed(checkSessionRate('branch:ip', 10, now), `session create ${attempt}`);
}
retryAfter(checkSessionRate('branch:ip', 10, now), 'session create 11');
for (let attempt = 1; attempt <= 30; attempt += 1) {
  assert.equal(noteBranchSessionCreated('branch-alert', now), false, 'alert before 30 sessions');
}
assert.equal(noteBranchSessionCreated('branch-alert', now), true, 'alert after 30 sessions');
console.log('session: branch+IP limit enforced, and >30 creates/minute logs the 11.5 alert');

resetDeviceLimits();
for (let attempt = 1; attempt <= 60; attempt += 1) {
  allowed(takeDeviceRequest('device-session', now), `device request ${attempt}`);
}
retryAfter(takeDeviceRequest('device-session', now), 'device request 61');
for (let attempt = 1; attempt <= 5; attempt += 1) {
  allowed(checkOrderLimit('device-orders', now), `order ${attempt}`);
  recordOrderCreated('device-orders', now);
}
retryAfter(checkOrderLimit('device-orders', now), 'order 6');
console.log('device: 60 requests/minute and 5 orders/hour, each then 429 with Retry-After');

resetLoginRateLimiter();
resetSessionRateLimiter();
resetDeviceLimits();
console.log('rate limits OK');
