const MINUTE_MS = 60_000;
const HOUR_MS = 60 * 60_000;
const REQUESTS_PER_MINUTE = 60;
const ORDERS_PER_HOUR = 5;

// shortcut: in-memory device limits, reset on restart and not shared between processes; move them to a shared store when the API runs more than one instance.
const requests = new Map<string, number[]>();
const orders = new Map<string, number[]>();

export type LimitResult =
  | { allowed: true }
  | { allowed: false; retryAfterSeconds: number };

function recent(key: string, windowMs: number, now: number): number[] {
  return (requests.get(key) ?? []).filter((time) => time > now - windowMs);
}

function limited(times: number[], windowMs: number, now: number): LimitResult {
  return {
    allowed: false,
    retryAfterSeconds: Math.max(1, Math.ceil((times[0]! + windowMs - now) / 1000)),
  };
}

/** Section 7.7: 60 requests per device session per minute. */
export function takeDeviceRequest(sessionId: string, now = Date.now()): LimitResult {
  const times = recent(`request:${sessionId}`, MINUTE_MS, now);
  if (times.length >= REQUESTS_PER_MINUTE) return limited(times, MINUTE_MS, now);
  times.push(now);
  requests.set(`request:${sessionId}`, times);
  return { allowed: true };
}

/** Section 7.7: 5 orders created per device session per hour. */
export function checkOrderLimit(sessionId: string, now = Date.now()): LimitResult {
  const times = (orders.get(sessionId) ?? []).filter((time) => time > now - HOUR_MS);
  orders.set(sessionId, times);
  if (times.length >= ORDERS_PER_HOUR) return limited(times, HOUR_MS, now);
  return { allowed: true };
}

export function recordOrderCreated(sessionId: string, now = Date.now()): void {
  const times = (orders.get(sessionId) ?? []).filter((time) => time > now - HOUR_MS);
  times.push(now);
  orders.set(sessionId, times);
}

export function resetDeviceLimits(): void {
  requests.clear();
  orders.clear();
}
