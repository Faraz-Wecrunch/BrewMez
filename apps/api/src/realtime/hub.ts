import type { Response } from 'express';

/** Section 9: an in-memory SSE hub. One API instance in R1, so no pub/sub yet. */
export const REALTIME_EVENTS = [
  'order.created',
  'order.updated',
  'ticket.updated',
  'table.updated',
  'availability.changed',
  'menu.changed',
  'session.revoked',
] as const;
export type RealtimeEvent = (typeof REALTIME_EVENTS)[number];

interface Subscriber {
  res: Response;
  heartbeat: NodeJS.Timeout;
}

const channels = new Map<string, Set<Subscriber>>();
let nextId = 1;

export function branchChannel(branchId: string): string {
  return `branch:${branchId}`;
}

export function deviceChannel(deviceSessionId: string): string {
  return `device:${deviceSessionId}`;
}

export function subscribe(res: Response, channel: string): void {
  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();
  res.write('retry: 3000\n\n');

  const heartbeat = setInterval(() => {
    if (!res.writableEnded) res.write(': heartbeat\n\n');
  }, 25_000);
  heartbeat.unref();

  let subscribers = channels.get(channel);
  if (!subscribers) {
    subscribers = new Set();
    channels.set(channel, subscribers);
  }
  const subscriber: Subscriber = { res, heartbeat };
  subscribers.add(subscriber);

  const cleanup = () => {
    clearInterval(heartbeat);
    subscribers?.delete(subscriber);
    res.off('close', cleanup);
  };
  res.once('close', cleanup);
}

export function publish(channel: string, event: RealtimeEvent, data: object): void {
  const subscribers = channels.get(channel);
  if (!subscribers || subscribers.size === 0) return;
  const payload = `event: ${event}\nid: ${nextId++}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const subscriber of subscribers) {
    if (!subscriber.res.writableEnded) subscriber.res.write(payload);
  }
}

/** Tests reset the hub between cases; the server never clears live connections. */
export function clearHub(): void {
  for (const subscribers of channels.values()) {
    for (const subscriber of subscribers) clearInterval(subscriber.heartbeat);
    subscribers.clear();
  }
  channels.clear();
  nextId = 1;
}
