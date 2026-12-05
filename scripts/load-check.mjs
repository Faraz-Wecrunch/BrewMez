#!/usr/bin/env node
/**
 * Load check before the pilot (spec 12.1): 50 phones browsing the menu, 20 orders per minute for
 * 10 minutes and 20 staff SSE connections. Prints p50/p95/p99 per endpoint and exits non-zero when
 * menu or order p95 is above 300 ms or any call fails.
 *
 * Run it against staging, not the shop's live database. Env:
 *   BASE_URL (default http://localhost:3000), LOAD_QR_TOKEN (a table QR token),
 *   STAFF_EMAIL, STAFF_PASSWORD, LOAD_PHONES, LOAD_ORDER_RATE, LOAD_DURATION_MIN, LOAD_SSE
 */
const BASE_URL = (process.env.BASE_URL ?? 'http://localhost:3000').replace(/\/$/, '');
const QR_TOKEN = process.env.LOAD_QR_TOKEN;
const STAFF_EMAIL = process.env.STAFF_EMAIL;
const STAFF_PASSWORD = process.env.STAFF_PASSWORD;
const PHONES = Number(process.env.LOAD_PHONES ?? 50);
const ORDER_RATE = Number(process.env.LOAD_ORDER_RATE ?? 20);
const DURATION_MIN = Number(process.env.LOAD_DURATION_MIN ?? 10);
const SSE_COUNT = Number(process.env.LOAD_SSE ?? 20);
const TARGET_P95_MS = 300;

if (!QR_TOKEN || !STAFF_EMAIL || !STAFF_PASSWORD) {
  console.error('Set LOAD_QR_TOKEN, STAFF_EMAIL and STAFF_PASSWORD (see scripts/load-check.mjs).');
  process.exit(2);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const durationMs = DURATION_MIN * 60_000;
const latencies = new Map();
const failures = new Map();
let eventCount = 0;
let sseDisconnects = 0;

function record(kind, ms) {
  if (!latencies.has(kind)) latencies.set(kind, []);
  latencies.get(kind).push(ms);
}

function fail(kind) {
  failures.set(kind, (failures.get(kind) ?? 0) + 1);
}

function percentile(values, p) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))];
}

function setCookies(response) {
  return response.headers
    .getSetCookie()
    .map((line) => line.split(';')[0])
    .join('; ');
}

const jsonHeaders = (cookie) => ({
  cookie,
  'content-type': 'application/json',
  'x-requested-by': 'web',
  origin: BASE_URL,
});

async function call(kind, path, init, cookie, latencyKind = kind) {
  const started = performance.now();
  try {
    const response = await fetch(`${BASE_URL}${path}`, {
      ...init,
      headers: { ...(init.headers ?? {}), ...(cookie ? { cookie } : {}) },
    });
    const ms = performance.now() - started;
    record(latencyKind, ms);
    // 304 is the normal answer to If-None-Match, not a failure.
    if (!response.ok && response.status !== 304) {
      fail(kind);
      return { response, body: null };
    }
    return { response, body: await response.json().catch(() => null) };
  } catch (error) {
    record(latencyKind, performance.now() - started);
    fail(kind);
    return { response: null, body: null, error };
  }
}

async function staffSession() {
  const { response, body } = await call('staff login', '/api/s/auth/login', {
    method: 'POST',
    headers: jsonHeaders(''),
    body: JSON.stringify({ email: STAFF_EMAIL, password: STAFF_PASSWORD }),
  });
  if (!response?.ok) throw new Error(`Staff login failed: ${JSON.stringify(body)}`);
  return setCookies(response);
}

async function openSse(cookie) {
  const controller = new AbortController();
  const task = (async () => {
    try {
      const response = await fetch(`${BASE_URL}/api/s/events`, {
        headers: { cookie, accept: 'text/event-stream' },
        signal: controller.signal,
      });
      if (!response.ok || !response.body) throw new Error(`SSE HTTP ${response.status}`);
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';
        for (const line of lines) if (line.startsWith('data:')) eventCount += 1;
      }
      sseDisconnects += 1;
    } catch {
      if (!controller.signal.aborted) sseDisconnects += 1;
    }
  })();
  return { controller, task };
}

async function openPhone(index) {
  const { response } = await call('session', '/api/c/session', {
    method: 'POST',
    headers: jsonHeaders(''),
    body: JSON.stringify({ qrToken: QR_TOKEN, clientDeviceId: `load-${Date.now()}-${index}` }),
  });
  if (!response?.ok) return null;
  const cookie = setCookies(response);
  let etag = '';
  const menu = await call(
    'menu',
    '/api/c/menu',
    { headers: etag ? { 'if-none-match': etag } : {} },
    cookie,
    'menu',
  );
  etag = menu.response?.headers.get('etag') ?? '';
  return { cookie, etag, orders: 0 };
}

function firstOrderableItem(menu) {
  for (const category of menu.categories) {
    for (const item of category.items) {
      if (!item.available || item.sizes.length === 0) continue;
      const size = item.sizes.find((entry) => entry.isDefault) ?? item.sizes[0];
      const optionGroups = item.optionGroups ?? [];
      if (optionGroups.some((group) => group.minSelect > 0)) continue;
      return { itemId: item.id, sizeId: size.id };
    }
  }
  return null;
}

async function placeOrder(phone, staffCookie, item) {
  const { response, body } = await call('order', '/api/c/orders', {
    method: 'POST',
    headers: { ...jsonHeaders(''), 'idempotency-key': crypto.randomUUID() },
    body: JSON.stringify({
      items: [{ itemId: item.itemId, sizeId: item.sizeId, quantity: 1, optionIds: [] }],
      paymentPref: 'table',
    }),
  }, phone.cookie);
  phone.orders += 1;
  const orderId = body?.data?.id;
  if (response?.ok && orderId) {
    await call('accept', `/api/s/orders/${orderId}/accept`, {
      method: 'POST',
      headers: jsonHeaders(''),
    }, staffCookie);
  }
}

const staffCookie = await staffSession();
const sse = await Promise.all(Array.from({ length: SSE_COUNT }, () => openSse(staffCookie)));

const phones = (
  await Promise.all(Array.from({ length: PHONES }, (_, index) => openPhone(index)))
).filter(Boolean);
if (phones.length === 0) throw new Error('No device session could be created');

const menu = (await call('menu', '/api/c/menu', {}, phones[0].cookie)).body?.data;
const item = firstOrderableItem(menu);
if (!item) throw new Error('No orderable menu item found');

console.log(
  `Load check: ${phones.length} phones, ${ORDER_RATE} orders/min, ${DURATION_MIN} min, ` +
    `${SSE_COUNT} staff SSE, target p95 < ${TARGET_P95_MS} ms`,
);

const stopAt = Date.now() + durationMs;
const startedAt = Date.now();

async function browse(phone) {
  while (Date.now() < stopAt) {
    await call('menu', '/api/c/menu', { headers: { 'if-none-match': phone.etag } }, phone.cookie);
    await sleep(8_000 + Math.random() * 4_000);
  }
}

async function orderLoop() {
  const interval = 60_000 / ORDER_RATE;
  let index = 0;
  while (Date.now() < stopAt) {
    const phone = phones[index % phones.length];
    index += 1;
    if (phone.orders < 5) await placeOrder(phone, staffCookie, item);
    await sleep(interval);
  }
}

await Promise.all([orderLoop(), ...phones.map(browse)]);
for (const connection of sse) connection.controller.abort();
await Promise.allSettled(sse.map((connection) => connection.task));

const orderTotal = phones.reduce((sum, phone) => sum + phone.orders, 0);
let failed = false;

console.log('\nEndpoint                 calls     p50      p95      p99   errors');
for (const [kind, values] of latencies) {
  const errors = failures.get(kind) ?? 0;
  console.log(
    `${kind.padEnd(22)} ${String(values.length).padStart(6)} ` +
      `${percentile(values, 50).toFixed(0).padStart(7)} ms ` +
      `${percentile(values, 95).toFixed(0).padStart(7)} ms ` +
      `${percentile(values, 99).toFixed(0).padStart(7)} ms ${String(errors).padStart(7)}`,
  );
  if (['menu', 'order'].includes(kind) && percentile(values, 95) > TARGET_P95_MS && errors === 0) {
    failed = true;
  }
  if (errors > 0) failed = true;
}

const expectedEvents = orderTotal * 2;
console.log(
  `\nOrders placed: ${orderTotal} in ${((Date.now() - startedAt) / 60_000).toFixed(1)} min. ` +
    `SSE events: ${eventCount} (expected at least ${expectedEvents}), disconnects: ${sseDisconnects}`,
);
if (eventCount < expectedEvents) failed = true;
if (sseDisconnects > 0) failed = true;

console.log(failed ? '\nFAIL' : '\nPASS');
process.exit(failed ? 1 : 0);
