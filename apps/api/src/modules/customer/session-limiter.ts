const WINDOW_MS = 60 * 60 * 1000;
const BRANCH_WINDOW_MS = 60 * 1000;
const BRANCH_ALERT_THRESHOLD = 30;
const PRUNE_AT = 5000;

/** Per-process session creates per branch and IP. Good enough for one API process in R1. */
// shortcut: in-memory limiter, resets on restart and is not shared between processes; move to a shared store when the API runs more than one instance.
const attempts = new Map<string, number[]>();
const branchCreates = new Map<string, number[]>();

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
  branchCreates.clear();
}

/** 11.5: warn when one branch creates more than 30 sessions in a minute. */
export function noteBranchSessionCreated(branchId: string, now = Date.now()): boolean {
  const cutoff = now - BRANCH_WINDOW_MS;
  const recent = (branchCreates.get(branchId) ?? []).filter((time) => time > cutoff);
  recent.push(now);
  branchCreates.set(branchId, recent);

  if (branchCreates.size > PRUNE_AT) {
    for (const [key, times] of branchCreates) {
      if (times.every((time) => time <= cutoff)) branchCreates.delete(key);
    }
  }

  return recent.length > BRANCH_ALERT_THRESHOLD;
}
