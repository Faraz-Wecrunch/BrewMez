import type { DeviceSession } from '@brewmez/shared';

const TOKEN_KEY = 'brewmez.qrToken';
const DEVICE_KEY = 'brewmez.clientDeviceId';
const SESSION_KEY = 'brewmez.session';

export interface StoredSession extends DeviceSession {
  qrToken: string;
}

/** Section 7.1: a stable client device id, created once per browser. */
export function getClientDeviceId(): string {
  let id = localStorage.getItem(DEVICE_KEY);
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem(DEVICE_KEY, id);
  }
  return id;
}

export function saveSession(session: StoredSession): void {
  localStorage.setItem(TOKEN_KEY, session.qrToken);
  localStorage.setItem(SESSION_KEY, JSON.stringify(session));
}

export function loadSession(): StoredSession | null {
  const raw = localStorage.getItem(SESSION_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as StoredSession;
    if (!parsed.qrToken || !parsed.brand) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function currentTableToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function clearSession(): void {
  localStorage.removeItem(SESSION_KEY);
}
