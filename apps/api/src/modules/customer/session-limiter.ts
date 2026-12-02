const WINDOW_MS = 60 * 60 * 1000;

/** Per-process session creates per branch and IP. Good enough for one API process in R1. */
// shortcut: in-memory limiter, resets on restart and is not shared between processes; move to a shared store when the API runs more than one instance.
const attempts = new Map<string, number[]>();

export type SessionRate =
  | { allowed: true }
  | { allowed: false; retryAfterSeconds: number };

export function checkSessionRate(key: string, limit: number, now = Date.now()): SessionRate {
  const cutoff = now - WINDOW_MS;
  const recent = (attempts.get(key) ?? []).filter((time) => time > cutoff);

  if (recent.length >= limit) {
    attempts.set(key, recent);
    return {
      allowed: false,
      retryAfterSeconds: Math.max(1, Math.ceil((recent[0]! + WINDOW_MS - now) / 1000)),
    };
  }

  recent.push(now);
  attempts.set(key, recent);
  return { allowed: true };
}

export function resetSessionRateLimiter(): void {
  attempts.clear();
}
