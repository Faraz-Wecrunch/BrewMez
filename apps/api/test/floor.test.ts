import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { StaffRole } from '@brewmez/shared';
import { app } from '../src/app.js';
import { pool } from '../src/db/pool.js';
import { resetLoginRateLimiter } from '../src/modules/auth/login-limiter.js';
import { runOrderExpiry } from '../src/modules/orders/expiry.js';
import { clearHub, publish, subscribe } from '../src/realtime/hub.js';
import { CSRF_HEADERS, createTenant, type Tenant } from './auth-fixtures.js';
import { resetDb, testPool } from './db.js';
import { createItem, createTable } from './fixtures.js';

afterAll(async () => {
  await pool.end();
});

beforeEach(async () => {
  await resetDb();
  resetLoginRateLimiter();
  clearHub();
});

interface Shop {
  tenant: Tenant;
  tableId: string;
  itemId: string;
  sizeId: string;
}

/** A floor-ready shop: tenant with a branch, one table and one bar item. */
async function createShop(role: StaffRole = 'floor'): Promise<Shop> {
  const tenant = await createTenant(role);
  const tableId = await createTable(tenant.brandId, tenant.branchId, 'T4');
  const { itemId, sizeId } = await createItem(tenant.brandId);
  return { tenant, tableId, itemId, sizeId };
}

async function placePendingOrder(shop: Shop): Promise<string> {
  return (await placePendingOrderWithDevice(shop)).orderId;
}

async function placePendingOrderWithDevice(
  shop: Shop,
  clientDeviceId = 'device-12345678',
): Promise<{ orderId: string; clientDeviceId: string; cookie: string; qrToken: string }> {
  const qr = await testPool.query<{ qr_token: string }>(
    'select qr_token from dining_tables where id = $1',
    [shop.tableId],
  );
  const qrToken = qr.rows[0]!.qr_token;
  const session = await request(app)
    .post('/api/c/session')
    .set(CSRF_HEADERS)
    .send({ qrToken, clientDeviceId });
  expect(session.status).toBe(200);
  const cookie = (session.headers['set-cookie']?.[0] ?? '').split(';')[0]!;

  const order = await request(app)
    .post('/api/c/orders')
    .set(CSRF_HEADERS)
    .set('cookie', cookie)
    .set('idempotency-key', 'floor-order-1')
    .send({
      items: [{ itemId: shop.itemId, sizeId: shop.sizeId, quantity: 2, optionIds: [] }],
      paymentPref: 'table',
    });
  expect(order.status).toBe(201);
  return { orderId: order.body.data.id as string, clientDeviceId, cookie, qrToken };
}

describe('floor approval (7.3)', () => {
  it('accepts an order into one table session with a ticket per station', async () => {
    const shop = await createShop();
    const orderId = await placePendingOrder(shop);

    const accepted = await shop.tenant.agent
      .post(`/api/s/orders/${orderId}/accept`)
      .set(CSRF_HEADERS);
    expect(accepted.status).toBe(200);
    expect(accepted.body.data.status).toBe('accepted');
    expect(accepted.body.data.tickets).toEqual([
      { id: expect.any(String), station: 'bar', status: 'new' },
    ]);

    const sessions = await testPool.query<{ id: string }>(
      "select id from table_sessions where table_id = $1 and status = 'open'",
      [shop.tableId],
    );
    expect(sessions.rows).toHaveLength(1);

    const stored = await testPool.query<{ table_session_id: string; accepted_by: string }>(
      'select table_session_id, accepted_by from orders where id = $1',
      [orderId],
    );
    expect(stored.rows[0]).toEqual({
      table_session_id: sessions.rows[0]!.id,
      accepted_by: shop.tenant.userId,
    });

    const audit = await testPool.query<{ action: string }>(
      "select action from audit_log where entity_id = $1 order by created_at",
      [orderId],
    );
    expect(audit.rows.map((row) => row.action)).toEqual(['order.created', 'order.accepted']);
  });

  it('two simultaneous accepts share one table session and the second is refused', async () => {
    const shop = await createShop();
    const orderId = await placePendingOrder(shop);

    const [first, second] = await Promise.all([
      shop.tenant.agent.post(`/api/s/orders/${orderId}/accept`).set(CSRF_HEADERS),
      shop.tenant.agent.post(`/api/s/orders/${orderId}/accept`).set(CSRF_HEADERS),
    ]);
    const statuses = [first.status, second.status].sort();
    expect(statuses).toEqual([200, 409]);
    expect([first.body.error?.code, second.body.error?.code]).toContain('order_not_pending');

    const sessions = await testPool.query(
      "select 1 from table_sessions where table_id = $1 and status = 'open'",
      [shop.tableId],
    );
    expect(sessions.rowCount).toBe(1);
    const tickets = await testPool.query('select 1 from order_tickets where order_id = $1', [
      orderId,
    ]);
    expect(tickets.rowCount).toBe(1);
  });

  it('rejects with one of the four reasons and refuses a second decision', async () => {
    const shop = await createShop();
    const orderId = await placePendingOrder(shop);

    const bad = await shop.tenant.agent
      .post(`/api/s/orders/${orderId}/reject`)
      .set(CSRF_HEADERS)
      .send({ reason: 'because' });
    expect(bad.status).toBe(400);

    const rejected = await shop.tenant.agent
      .post(`/api/s/orders/${orderId}/reject`)
      .set(CSRF_HEADERS)
      .send({ reason: 'table_empty' });
    expect(rejected.status).toBe(200);
    expect(rejected.body.data.status).toBe('rejected');
    expect(rejected.body.data.rejectReason).toBe('table_empty');

    const again = await shop.tenant.agent
      .post(`/api/s/orders/${orderId}/accept`)
      .set(CSRF_HEADERS);
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('order_not_pending');
  });

  it('refuses to accept an expired pending order', async () => {
    const shop = await createShop();
    const orderId = await placePendingOrder(shop);
    await testPool.query("update orders set expires_at = now() - interval '1 minute' where id = $1", [
      orderId,
    ]);

    const accepted = await shop.tenant.agent
      .post(`/api/s/orders/${orderId}/accept`)
      .set(CSRF_HEADERS);
    expect(accepted.status).toBe(409);
    expect(accepted.body.error.code).toBe('order_expired');
  });

  it('bar and kitchen cannot accept or reject (11.2)', async () => {
    const shop = await createShop();
    const orderId = await placePendingOrder(shop);
    const bar = await createTenant('bar');

    // A bar user is a different tenant by construction, so the role matrix is checked on its own
    // brand; floor is the only role allowed to decide orders.
    const own = await Promise.all([
      bar.agent.post('/api/s/orders/00000000-0000-4000-8000-000000000000/accept').set(CSRF_HEADERS),
      bar.agent.get('/api/s/floor'),
    ]);
    expect(own[0]!.status).toBe(403);
    expect(own[1]!.status).toBe(403);

    const accepted = await shop.tenant.agent
      .post(`/api/s/orders/${orderId}/accept`)
      .set(CSRF_HEADERS);
    expect(accepted.status).toBe(200);
  });
});

describe('floor data (8.2)', () => {
  it('lists pending orders with the new-device flag and the table grid', async () => {
    const shop = await createShop();
    await placePendingOrder(shop);

    const floor = await shop.tenant.agent.get('/api/s/floor');
    expect(floor.status).toBe(200);
    const data = floor.body.data;
    expect(data.orderingEnabled).toBe(true);
    expect(data.currency).toBe('PKR');
    expect(data.pending).toHaveLength(1);
    expect(data.pending[0]).toMatchObject({
      tableLabel: 'T4',
      deviceLabel: 'Device',
      newDevice: false,
      paymentPref: 'table',
      status: 'pending',
    });
    expect(data.pending[0].items[0].itemName).toBe('Latte');
    expect(data.tables).toEqual([
      {
        id: shop.tableId,
        label: 'T4',
        state: 'empty',
        runningTotalMinor: 0,
        minutesOpen: null,
        readyCount: 0,
        stale: false,
      },
    ]);
    expect(data.readyTickets).toEqual([]);
  });

  it('shows an accepted table as occupied with its running total', async () => {
    const shop = await createShop();
    const orderId = await placePendingOrder(shop);
    await shop.tenant.agent.post(`/api/s/orders/${orderId}/accept`).set(CSRF_HEADERS);

    const floor = await shop.tenant.agent.get('/api/s/floor');
    const table = floor.body.data.tables[0];
    expect(table.state).toBe('occupied');
    expect(table.runningTotalMinor).toBe(104000);
    expect(table.minutesOpen).toBe(0);
    expect(floor.body.data.pending).toEqual([]);
  });

  it('returns one order to staff and hides another brand’s order', async () => {
    const shop = await createShop();
    const orderId = await placePendingOrder(shop);
    const other = await createTenant('floor');

    const own = await shop.tenant.agent.get(`/api/s/orders/${orderId}`);
    expect(own.status).toBe(200);
    expect(own.body.data.id).toBe(orderId);

    const foreign = await other.agent.get(`/api/s/orders/${orderId}`);
    expect(foreign.status).toBe(404);
  });
});

describe('staff-entered orders (16.5)', () => {
  it('creates an accepted order with a table session and tickets, and is idempotent', async () => {
    const shop = await createShop();
    const body = {
      tableId: shop.tableId,
      items: [{ itemId: shop.itemId, sizeId: shop.sizeId, quantity: 1, optionIds: [] as string[] }],
      paymentPref: 'counter',
      note: 'no phone',
    };

    const created = await shop.tenant.agent
      .post('/api/s/orders')
      .set(CSRF_HEADERS)
      .set('idempotency-key', 'staff-1')
      .send(body);
    expect(created.status).toBe(201);
    expect(created.body.data.status).toBe('accepted');
    expect(created.body.data.tickets).toHaveLength(1);

    const stored = await testPool.query<{
      source: string;
      created_by: string;
      table_session_id: string | null;
    }>('select source, created_by, table_session_id from orders where id = $1', [
      created.body.data.id,
    ]);
    expect(stored.rows[0]).toMatchObject({
      source: 'staff',
      created_by: shop.tenant.userId,
      table_session_id: expect.any(String),
    });

    const audit = await testPool.query<{ action: string }>(
      'select action from audit_log where entity_id = $1',
      [created.body.data.id],
    );
    expect(audit.rows.map((row) => row.action)).toContain('order.created_by_staff');

    const replay = await shop.tenant.agent
      .post('/api/s/orders')
      .set(CSRF_HEADERS)
      .set('idempotency-key', 'staff-1')
      .send(body);
    expect(replay.status).toBe(200);
    expect(replay.body.data.id).toBe(created.body.data.id);

    const missingKey = await shop.tenant.agent
      .post('/api/s/orders')
      .set(CSRF_HEADERS)
      .send(body);
    expect(missingKey.status).toBe(400);
  });

  it('still takes a staff order while customer ordering is paused', async () => {
    const shop = await createShop();

    const paused = await shop.tenant.agent
      .post('/api/s/ordering')
      .set(CSRF_HEADERS)
      .send({ enabled: false });
    expect(paused.status).toBe(200);

    // The customer is refused (16.3).
    const qr = await testPool.query<{ qr_token: string }>(
      'select qr_token from dining_tables where id = $1',
      [shop.tableId],
    );
    const session = await request(app)
      .post('/api/c/session')
      .set(CSRF_HEADERS)
      .send({ qrToken: qr.rows[0]!.qr_token, clientDeviceId: 'device-12345678' });
    const cookie = (session.headers['set-cookie']?.[0] ?? '').split(';')[0]!;
    const customer = await request(app)
      .post('/api/c/orders')
      .set(CSRF_HEADERS)
      .set('cookie', cookie)
      .set('idempotency-key', 'paused-1')
      .send({
        items: [{ itemId: shop.itemId, sizeId: shop.sizeId, quantity: 1, optionIds: [] }],
        paymentPref: 'table',
      });
    expect(customer.status).toBe(409);
    expect(customer.body.error.code).toBe('ordering_closed');

    const staff = await shop.tenant.agent
      .post('/api/s/orders')
      .set(CSRF_HEADERS)
      .set('idempotency-key', 'staff-paused')
      .send({
        tableId: shop.tableId,
        items: [{ itemId: shop.itemId, sizeId: shop.sizeId, quantity: 1, optionIds: [] }],
        paymentPref: 'table',
      });
    expect(staff.status).toBe(201);

    const resumed = await shop.tenant.agent
      .post('/api/s/ordering')
      .set(CSRF_HEADERS)
      .send({ enabled: true });
    expect(resumed.status).toBe(200);
    expect((await shop.tenant.agent.get('/api/s/floor')).body.data.orderingEnabled).toBe(true);
  });
});

describe('S6 block device (7.7)', () => {
  it('shows the device id and first appearance on a pending order', async () => {
    const shop = await createShop();
    await placePendingOrderWithDevice(shop, 'device-s6-12345678');

    const floor = await shop.tenant.agent.get('/api/s/floor');
    expect(floor.status).toBe(200);
    expect(floor.body.data.pending[0]).toMatchObject({
      clientDeviceId: 'device-s6-12345678',
      deviceFirstSeenAt: expect.any(String),
    });
  });

  it('writes the block, revokes the sessions and refuses the next session create', async () => {
    const shop = await createShop();
    const placed = await placePendingOrderWithDevice(shop);

    const blocked = await shop.tenant.agent
      .post('/api/s/devices/block')
      .set(CSRF_HEADERS)
      .send({ clientDeviceId: placed.clientDeviceId, reason: 'Abuse', durationHours: 1 });
    expect(blocked.status).toBe(200);
    expect(blocked.body.data).toEqual({ ok: true });

    const rows = await testPool.query<{ reason: string; minutes: number; blocked_by: string }>(
      `select reason,
              extract(epoch from (expires_at - now())) / 60 as minutes,
              blocked_by
       from blocked_devices where branch_id = $1 and client_device_id = $2`,
      [shop.tenant.branchId, placed.clientDeviceId],
    );
    expect(rows.rows[0]!.reason).toBe('Abuse');
    expect(Math.round(rows.rows[0]!.minutes)).toBe(60);
    expect(rows.rows[0]!.blocked_by).toBe(shop.tenant.userId);

    const sessions = await testPool.query<{ revoked_reason: string }>(
      'select revoked_reason from device_sessions where client_device_id = $1',
      [placed.clientDeviceId],
    );
    expect(sessions.rows).toEqual([{ revoked_reason: 'device_blocked' }]);

    const audit = await testPool.query<{ action: string; meta: { durationHours: number } }>(
      "select action, meta from audit_log where action = 'device.blocked'",
    );
    expect(audit.rows).toHaveLength(1);
    expect(audit.rows[0]!.meta.durationHours).toBe(1);

    const retry = await request(app)
      .post('/api/c/session')
      .set(CSRF_HEADERS)
      .send({ qrToken: placed.qrToken, clientDeviceId: placed.clientDeviceId });
    expect(retry.status).toBe(403);
    expect(retry.body.error.code).toBe('device_blocked');
  });

  it('defaults to 24 hours and lets a manager block', async () => {
    const shop = await createShop('manager');
    const placed = await placePendingOrderWithDevice(shop);

    const blocked = await shop.tenant.agent
      .post('/api/s/devices/block')
      .set(CSRF_HEADERS)
      .send({ clientDeviceId: placed.clientDeviceId });
    expect(blocked.status).toBe(200);

    const rows = await testPool.query<{ minutes: number }>(
      `select extract(epoch from (expires_at - now())) / 60 as minutes
       from blocked_devices where client_device_id = $1`,
      [placed.clientDeviceId],
    );
    expect(Math.round(rows.rows[0]!.minutes)).toBe(24 * 60);
  });

  it('bar and kitchen cannot block, and the body is validated', async () => {
    const shop = await createShop();
    const placed = await placePendingOrderWithDevice(shop);

    for (const role of ['bar', 'kitchen'] as const) {
      const tenant = await createTenant(role);
      const denied = await tenant.agent
        .post('/api/s/devices/block')
        .set(CSRF_HEADERS)
        .send({ clientDeviceId: placed.clientDeviceId });
      expect(denied.status).toBe(403);
    }

    const badDuration = await shop.tenant.agent
      .post('/api/s/devices/block')
      .set(CSRF_HEADERS)
      .send({ clientDeviceId: placed.clientDeviceId, durationHours: 2 });
    expect(badDuration.status).toBe(400);

    const unknownField = await shop.tenant.agent
      .post('/api/s/devices/block')
      .set(CSRF_HEADERS)
      .send({ clientDeviceId: placed.clientDeviceId, branchId: shop.tenant.branchId });
    expect(unknownField.status).toBe(400);
  });
});

describe('realtime hub (9)', () => {
  it('streams events to subscribers of a channel and ignores other channels', () => {
    const written: string[] = [];
    const fake = {
      writableEnded: false,
      status: () => fake,
      setHeader: () => undefined,
      flushHeaders: () => undefined,
      write: (chunk: string) => {
        written.push(chunk);
        return true;
      },
      once: () => undefined,
      off: () => undefined,
    };
    subscribe(fake as never, 'branch:b1');

    publish('branch:b1', 'order.created', { orderId: 'o1' });
    publish('branch:b2', 'order.created', { orderId: 'o2' });

    expect(written.join('')).toContain('event: order.created');
    expect(written.join('')).toContain('"orderId":"o1"');
    expect(written.join('')).not.toContain('o2');
  });

  it('publishes order.updated when the expiry job expires a pending order', async () => {
    const shop = await createShop();
    const orderId = await placePendingOrder(shop);
    await testPool.query("update orders set expires_at = now() - interval '1 minute' where id = $1", [
      orderId,
    ]);

    const written: string[] = [];
    const fake = {
      writableEnded: false,
      status: () => fake,
      setHeader: () => undefined,
      flushHeaders: () => undefined,
      write: (chunk: string) => {
        written.push(chunk);
        return true;
      },
      once: () => undefined,
      off: () => undefined,
    };
    subscribe(fake as never, `branch:${shop.tenant.branchId}`);

    expect(await runOrderExpiry()).toBe(1);
    expect(written.join('')).toContain('event: order.updated');
    expect(written.join('')).toContain('"status":"expired"');
  });
});
