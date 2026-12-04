import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';

/**
 * Section 9: EventSource reconnects by itself. Clients never patch state from the payload; they
 * invalidate the matching query keys. After 3 failed opens in a row the caller polls instead.
 */
function useEvents(
  path: string,
  invalidate: readonly string[][],
  enabled: boolean,
): { unstable: boolean } {
  const queryClient = useQueryClient();
  const [unstable, setUnstable] = useState(false);
  const keysRef = useRef(invalidate);
  keysRef.current = invalidate;

  useEffect(() => {
    if (!enabled) return;
    let failures = 0;
    let source: EventSource | null = null;

    const refresh = () => {
      for (const key of keysRef.current) {
        void queryClient.invalidateQueries({ queryKey: key });
      }
    };

    source = new EventSource(path, { withCredentials: true });
    source.onopen = () => {
      failures = 0;
      setUnstable(false);
      refresh();
    };
    source.onerror = () => {
      failures += 1;
      if (failures >= 3) setUnstable(true);
    };
    for (const event of EVENT_NAMES) source.addEventListener(event, refresh);

    return () => {
      for (const event of EVENT_NAMES) source.removeEventListener(event, refresh);
      source.close();
    };
  }, [path, enabled, queryClient]);

  return { unstable };
}

const EVENT_NAMES = [
  'order.created',
  'order.updated',
  'ticket.updated',
  'table.updated',
  'availability.changed',
  'menu.changed',
  'session.revoked',
] as const;

export function useStaffEvents(): { unstable: boolean } {
  return useEvents(
    '/api/s/events',
    [['floor'], ['staff-order'], ['staff-menu'], ['station-tickets'], ['availability'], ['staff-bill'], ['recently-closed'], ['order-history'], ['staff-order-detail'], ['today']],
    true,
  );
}

export function useCustomerEvents(enabled: boolean): { unstable: boolean } {
  return useEvents(
    '/api/c/events',
    [['customer-menu'], ['customer-orders'], ['customer-order'], ['customer-bill']],
    enabled,
  );
}
