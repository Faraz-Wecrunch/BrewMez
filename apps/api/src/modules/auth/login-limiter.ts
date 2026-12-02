const WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS = 20;
const PRUNE_AT = 5000;

/** Per-process login attempts per IP. Good enough for one API process in R1. */
// shortcut: in-memory limiter, resets on restart and is not shared between processes; move to a shared store when the API runs more than one instance.
const attempts = new Map<string, number[]>();

export type LoginRate =
  | { allowed: true }
  | { allowed: false; retryAfterSeconds: number };

export function checkLoginRate(ip: string, now = Date.now()): LoginRate {
  const cutoff = now - WINDOW_MS;
  const recent = (attempts.get(ip) ?? []).filter((time) => time > cutoff);

  if (recent.length >= MAX_ATTEMPTS) {
    attempts.set(ip, recent);
    return {
      allowed: false,
      retryAfterSeconds: Math.max(1, Math.ceil((recent[0]! + WINDOW_MS - now) / 1000)),
    };
  }

  recent.push(now);
  attempts.set(ip, recent);

  if (attempts.size > PRUNE_AT) {
    for (const [key, times] of attempts) {
      if (times.every((time) => time <= cutoff)) attempts.delete(key);
    }
  }

  return { allowed: true };
}

export function resetLoginRateLimiter(): void {
  attempts.clear();
}
