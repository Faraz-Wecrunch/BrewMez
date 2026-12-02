import type { CustomerMenu, DeviceSession } from '@brewmez/shared';
import { api, ApiError } from './api';
import { getClientDeviceId } from './table';

interface MenuCache {
  etag: string;
  data: CustomerMenu;
}

const cacheKey = (qrToken: string) => `brewmez.menu.${qrToken}`;

function readCache(qrToken: string): MenuCache | null {
  const raw = localStorage.getItem(cacheKey(qrToken));
  if (!raw) return null;
  try {
    return JSON.parse(raw) as MenuCache;
  } catch {
    return null;
  }
}

export function startDeviceSession(qrToken: string): Promise<DeviceSession> {
  return api.post<DeviceSession>('/api/c/session', {
    qrToken,
    clientDeviceId: getClientDeviceId(),
  });
}

/** GET /menu with the stored ETag, so an unchanged menu answers 304 and reuses the cache. */
export async function fetchMenu(qrToken: string): Promise<CustomerMenu> {
  const cached = readCache(qrToken);
  const response = await fetch('/api/c/menu', {
    credentials: 'include',
    headers: cached ? { 'if-none-match': cached.etag } : {},
  });

  if (response.status === 304 && cached) return cached.data;

  const payload = (await response.json().catch(() => null)) as
    | { data?: CustomerMenu; error?: { code: string; message: string } }
    | null;
  if (!response.ok) {
    throw new ApiError(
      payload?.error?.code ?? 'internal_error',
      payload?.error?.message ?? response.statusText,
      response.status,
    );
  }

  const etag = response.headers.get('etag') ?? '';
  const data = payload!.data as CustomerMenu;
  localStorage.setItem(cacheKey(qrToken), JSON.stringify({ etag, data }));
  return data;
}
