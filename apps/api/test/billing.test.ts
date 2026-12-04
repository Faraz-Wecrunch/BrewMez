import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { StaffRole } from '@brewmez/shared';
import { app } from '../src/app.js';
import { pool } from '../src/db/pool.js';
import { resetLoginRateLimiter } from '../src/modules/auth/login-limiter.js';
import { resetDeviceLimits } from '../src/modules/customer/device-limit.js';
import { resetSessionRateLimiter } from '../src/modules/customer/session-limiter.js';
import { CSRF_HEADERS, createTenant, type Tenant } from './auth-fixtures.js';
import { resetDb, testPool } from './db.js';
import { createItem, createTable } from './fixtures.js';

afterAll(async () => {
  await pool.end();
});

beforeEach(async () => {
  await resetDb();
  resetLoginRateLimiter();
  resetDeviceLimits();
  resetSessionRateLimiter();
});

interface Shop {
  tenant: Tenant;
  tableId: string;
  qrToken: string;
  itemId: string;
  sizeId: string;
}

async function createShop(role: StaffRole = 'owner'): Promise<Shop> {
  const tenant = await createTenant(role);
  await testPool.query(
    `insert into branch_tax_rules (branch_id, payment_method, rate_bps)
     values ($1, 'cash', 1600), ($1, 'card', 800), ($1, 'wallet', 800), ($1, 'other', 1600)`,
    [tenant.branchId],
  );
  const tableId = await createTable(tenant.brandId, tenant.branchId, 'T4');
  const { itemId, sizeId } = await createItem(tenant.brandId);
  const { rows } = await testPool.query<{ qr_token: string }>(
    'select qr_token from dining_tables where id = $1',
    [tableId],
  );
  return { tenant, tableId, qrToken: rows[0]!.qr_token, itemId, sizeId };
}

async function startDevice(shop: Shop, clientDeviceId: string): Promise<string> {
  const session = await request(app)
    .post('/api/c/session')
    .set(CSRF_HEADERS)
    .send({ qrToken: shop.qrToken, clientDeviceId });
  expect(session.status).toBe(200);
  return (session.headers['set-cookie']?.[0] ?? '').split(';')[0]!;
}

async function placeOrder(shop: Shop, cookie: string, key: string): Promise<string> {
  const order = await request(app)
    .post('/api/c/orders')
    .set(CSRF_HEADERS)
    .set('cookie', cookie)
    .set('idempotency-key', key)
    .send({
      items: [{ itemId: shop.itemId, sizeId: shop.sizeId, quantity: 2, optionIds: [] }],
      paymentPref: 'table',
    });
  expect(order.status).toBe(201);
  return order.body.data.id as string;
}

async function acceptedOrder(shop: Shop): Promise<{ orderId: string; cookie: string }> {
  const cookie = await startDevice(shop, 'device-billing-1');
  const orderId = await placeOrder(shop, cookie, 'billing-order-1');
  const accepted = await shop.tenant.agent
    .post(`/api/s/orders/${orderId}/accept`)
    .set(CSRF_HEADERS);
  expect(accepted.status).toBe(200);
  return { orderId, cookie };
}

async function openSessionId(tableId: string): Promise<string> {
  const { rows } = await testPool.query<{ id: string }>(
    "select id from table_sessions where table_id = $1 and status = 'open'",
    [tableId],
  );
  return rows[0]!.id;
}

describe('bill visibility (7.5)', () => {
  it('hides the bill until staff accept an order, then only that device may read it', async () => {
    const shop = await createShop();
    const cookie = await startDevice(shop, 'device-billing-1');

    const before = await request(app).get('/api/c/bill').set('cookie', cookie);
    expect(before.status).toBe(403);
    expect(before.body.error.code).toBe('bill_not_available');

    const orderId = await placeOrder(shop, cookie, 'billing-order-1');
    await shop.tenant.agent.post(`/api/s/orders/${orderId}/accept`).set(CSRF_HEADERS);

    const bill = await request(app).get('/api/c/bill').set('cookie', cookie);
    expect(bill.status).toBe(200);
    expect(bill.body.data.totalMinor).toBe(104000);
    expect(bill.body.data.orders).toHaveLength(1);
    expect(bill.body.data.taxRules).toEqual(
      expect.arrayContaining([{ paymentMethod: 'cash', rateBps: 1600 }]),
    );

    const otherDevice = await startDevice(shop, 'device-billing-2');
    const hidden = await request(app).get('/api/c/bill').set('cookie', otherDevice);
    expect(hidden.status).toBe(403);

    const otherTenant = await createTenant('owner');
    const foreign = await otherTenant.agent.get(`/api/s/tables/${shop.tableId}/bill`);
    expect(foreign.status).toBe(404);
  });
});

describe('closing a table (7.5, 16.12)', () => {
  it('records tax by method, closes the session and revokes every device', async () => {
    const shop = await createShop();
    const { cookie } = await acceptedOrder(shop);
    const sessionId = await openSessionId(shop.tableId);

    const close = await shop.tenant.agent
      .post(`/api/s/table-sessions/${sessionId}/close`)
      .set(CSRF_HEADERS)
      .send({ method: 'cash', amountMinor: 120640, externalReceiptRef: 'TILL-9' });
    expect(close.status).toBe(200);
    expect(close.body.data).toMatchObject({ totalMinor: 120640, closeReason: 'paid' });

    const payment = await testPool.query(
      'select method, subtotal_minor, tax_minor, amount_minor from payments where table_session_id = $1',
      [sessionId],
    );
    expect(payment.rows).toEqual([
      { method: 'cash', subtotal_minor: '104000', tax_minor: '16640', amount_minor: '120640' },
    ]);

    const session = await testPool.query(
      'select status, close_reason, total_minor, external_receipt_ref from table_sessions where id = $1',
      [sessionId],
    );
    expect(session.rows[0]).toEqual({
      status: 'closed',
      close_reason: 'paid',
      total_minor: '120640',
      external_receipt_ref: 'TILL-9',
    });

    const device = await testPool.query<{ revoked_reason: string; revoked_at: Date | null }>(
      'select revoked_reason, revoked_at from device_sessions where table_id = $1',
      [shop.tableId],
    );
    expect(device.rows[0]!.revoked_at).not.toBeNull();
    expect(device.rows[0]!.revoked_reason).toBe('table_closed');

    const expired = await request(app).get('/api/c/bill').set('cookie', cookie);
    expect(expired.status).toBe(401);
    expect(expired.body.error.code).toBe('session_expired');

    const orders = await testPool.query(
      "select status from orders where table_id = $1",
      [shop.tableId],
    );
    expect(orders.rows[0]!.status).toBe('completed');

    const audit = await testPool.query<{ action: string }>(
      'select action from audit_log where entity_id = $1 order by created_at',
      [sessionId],
    );
    expect(audit.rows.map((row) => row.action)).toEqual([
      'payment.recorded',
      'table_session.closed',
    ]);

    const again = await shop.tenant.agent
      .post(`/api/s/table-sessions/${sessionId}/close`)
      .set(CSRF_HEADERS)
      .send({ method: 'cash', amountMinor: 120640 });
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('invalid_transition');
  });

  it('rejects an amount that does not match the remaining bill', async () => {
    const shop = await createShop();
    await acceptedOrder(shop);
    const sessionId = await openSessionId(shop.tableId);

    const close = await shop.tenant.agent
      .post(`/api/s/table-sessions/${sessionId}/close`)
      .set(CSRF_HEADERS)
      .send({ method: 'cash', amountMinor: 104000 });
    expect(close.status).toBe(409);
    expect(close.body.error.code).toBe('amount_mismatch');

    const payments = await testPool.query('select 1 from payments where table_session_id = $1', [
      sessionId,
    ]);
    expect(payments.rowCount).toBe(0);
    const session = await testPool.query('select status from table_sessions where id = $1', [
      sessionId,
    ]);
    expect(session.rows[0]!.status).toBe('open');
  });

  it('requires a note for a no-payment close and writes no payment', async () => {
    const shop = await createShop();
    await acceptedOrder(shop);
    const sessionId = await openSessionId(shop.tableId);

    const missing = await shop.tenant.agent
      .post(`/api/s/table-sessions/${sessionId}/close`)
      .set(CSRF_HEADERS)
      .send({ reason: 'abandoned' });
    expect(missing.status).toBe(400);

    const closed = await shop.tenant.agent
      .post(`/api/s/table-sessions/${sessionId}/close`)
      .set(CSRF_HEADERS)
      .send({ reason: 'abandoned', note: 'Guests left without paying' });
    expect(closed.status).toBe(200);
    expect(closed.body.data).toMatchObject({ totalMinor: 104000, closeReason: 'abandoned' });

    const payments = await testPool.query('select 1 from payments where table_session_id = $1', [
      sessionId,
    ]);
    expect(payments.rowCount).toBe(0);

    const report = await shop.tenant.agent.get('/api/a/reports/today');
    expect(report.status).toBe(200);
    expect(report.body.data.unpaidCloses).toEqual({ count: 1, totalMinor: 104000 });
    expect(report.body.data.paidMinor).toBe(0);
  });
});

describe('void, reopen and Today (7.5, 16.4, 16.6)', () => {
  it('voids a line, recomputes totals, cancels its ticket and closes at zero', async () => {
    const shop = await createShop();
    await acceptedOrder(shop);
    const sessionId = await openSessionId(shop.tableId);

    const bill = await shop.tenant.agent.get(`/api/s/tables/${shop.tableId}/bill`);
    expect(bill.status).toBe(200);
    const lineId = bill.body.data.orders[0].items[0].id as string;

    const voided = await shop.tenant.agent
      .post(`/api/s/order-items/${lineId}/void`)
      .set(CSRF_HEADERS)
      .send({ reason: 'Spilled' });
    expect(voided.status).toBe(200);
    expect(voided.body.data.totalMinor).toBe(0);

    const ticket = await testPool.query(
      'select status from order_tickets where order_id = $1',
      [voided.body.data.id],
    );
    expect(ticket.rows[0]!.status).toBe('cancelled');

    const after = await shop.tenant.agent.get(`/api/s/tables/${shop.tableId}/bill`);
    expect(after.body.data.subtotalMinor).toBe(0);
    expect(after.body.data.remainingSubtotalMinor).toBe(0);

    const close = await shop.tenant.agent
      .post(`/api/s/table-sessions/${sessionId}/close`)
      .set(CSRF_HEADERS)
      .send({ method: 'cash', amountMinor: 0 });
    expect(close.status).toBe(200);
    const payments = await testPool.query('select 1 from payments where table_session_id = $1', [
      sessionId,
    ]);
    expect(payments.rowCount).toBe(0);
  });

  it('reopens inside the window and only asks for the remaining amount', async () => {
    const shop = await createShop();
    await acceptedOrder(shop);
    const sessionId = await openSessionId(shop.tableId);

    await shop.tenant.agent
      .post(`/api/s/table-sessions/${sessionId}/close`)
      .set(CSRF_HEADERS)
      .send({ method: 'cash', amountMinor: 120640 });

    const reopened = await shop.tenant.agent
      .post(`/api/s/table-sessions/${sessionId}/reopen`)
      .set(CSRF_HEADERS);
    expect(reopened.status).toBe(200);

    const bill = await shop.tenant.agent.get(`/api/s/tables/${shop.tableId}/bill`);
    expect(bill.status).toBe(200);
    expect(bill.body.data.payments).toHaveLength(1);
    expect(bill.body.data.remainingSubtotalMinor).toBe(0);

    const close = await shop.tenant.agent
      .post(`/api/s/table-sessions/${sessionId}/close`)
      .set(CSRF_HEADERS)
      .send({ method: 'card', amountMinor: 0 });
    expect(close.status).toBe(200);
    const payments = await testPool.query('select 1 from payments where table_session_id = $1', [
      sessionId,
    ]);
    expect(payments.rowCount).toBe(1);

    await testPool.query(
      "update table_sessions set status = 'closed', closed_at = now() - interval '40 minutes' where id = $1",
      [sessionId],
    );
    const late = await shop.tenant.agent
      .post(`/api/s/table-sessions/${sessionId}/reopen`)
      .set(CSRF_HEADERS);
    expect(late.status).toBe(409);
    expect(late.body.error.code).toBe('reopen_window_passed');
  });

  it('charges tax on the remaining subtotal after a reopen and a second order', async () => {
    const shop = await createShop();
    await acceptedOrder(shop);
    const sessionId = await openSessionId(shop.tableId);

    await shop.tenant.agent
      .post(`/api/s/table-sessions/${sessionId}/close`)
      .set(CSRF_HEADERS)
      .send({ method: 'cash', amountMinor: 120640 });
    await shop.tenant.agent.post(`/api/s/table-sessions/${sessionId}/reopen`).set(CSRF_HEADERS);

    const cookie = await startDevice(shop, 'device-billing-2');
    const orderId = await placeOrder(shop, cookie, 'billing-order-2');
    await shop.tenant.agent.post(`/api/s/orders/${orderId}/accept`).set(CSRF_HEADERS);

    const bill = await shop.tenant.agent.get(`/api/s/tables/${shop.tableId}/bill`);
    expect(bill.status).toBe(200);
    expect(bill.body.data).toMatchObject({
      subtotalMinor: 208000,
      remainingSubtotalMinor: 104000,
    });
    expect(bill.body.data.payOptions).toEqual(
      expect.arrayContaining([
        { method: 'cash', subtotalMinor: 104000, taxMinor: 16640, totalMinor: 120640 },
        { method: 'card', subtotalMinor: 104000, taxMinor: 8320, totalMinor: 112320 },
      ]),
    );

    const close = await shop.tenant.agent
      .post(`/api/s/table-sessions/${sessionId}/close`)
      .set(CSRF_HEADERS)
      .send({ method: 'card', amountMinor: 112320 });
    expect(close.status).toBe(200);
    expect(close.body.data.totalMinor).toBe(232960);

    const payments = await testPool.query(
      `select method, subtotal_minor, tax_minor, amount_minor
       from payments where table_session_id = $1 order by created_at, id`,
      [sessionId],
    );
    expect(payments.rows).toEqual([
      { method: 'cash', subtotal_minor: '104000', tax_minor: '16640', amount_minor: '120640' },
      { method: 'card', subtotal_minor: '104000', tax_minor: '8320', amount_minor: '112320' },
    ]);
  });

  it('refuses to reopen when the table has another open session', async () => {
    const shop = await createShop();
    await acceptedOrder(shop);
    const sessionId = await openSessionId(shop.tableId);

    await shop.tenant.agent
      .post(`/api/s/table-sessions/${sessionId}/close`)
      .set(CSRF_HEADERS)
      .send({ method: 'cash', amountMinor: 120640 });
    await testPool.query(
      "insert into table_sessions (brand_id, branch_id, table_id, status) values ($1, $2, $3, 'open')",
      [shop.tenant.brandId, shop.tenant.branchId, shop.tableId],
    );

    const reopen = await shop.tenant.agent
      .post(`/api/s/table-sessions/${sessionId}/reopen`)
      .set(CSRF_HEADERS);
    expect(reopen.status).toBe(409);
    expect(reopen.body.error.code).toBe('table_has_open_session');
  });

  it('reports the paid total, the billed subtotal, the method split and the history row', async () => {
    const shop = await createShop();
    const { orderId } = await acceptedOrder(shop);
    const sessionId = await openSessionId(shop.tableId);

    await shop.tenant.agent
      .post(`/api/s/table-sessions/${sessionId}/close`)
      .set(CSRF_HEADERS)
      .send({ method: 'cash', amountMinor: 120640 });

    const report = await shop.tenant.agent.get('/api/a/reports/today');
    expect(report.status).toBe(200);
    expect(report.body.data).toMatchObject({
      paidMinor: 120640,
      taxCollectedMinor: 16640,
      netPaidMinor: 104000,
      billedMinor: 104000,
      ordersCount: 1,
      averageOrderMinor: 104000,
    });
    expect(report.body.data.byMethod).toEqual([
      { method: 'cash', amountMinor: 120640, taxMinor: 16640, count: 1 },
    ]);
    expect(report.body.data.topItems).toEqual([
      { name: 'Latte', quantity: 2, revenueMinor: 104000 },
    ]);

    const history = await shop.tenant.agent.get('/api/s/orders/history');
    expect(history.status).toBe(200);
    expect(history.body.data.orders).toHaveLength(1);
    expect(history.body.data.orders[0]).toMatchObject({
      id: orderId,
      tableLabel: 'T4',
      status: 'completed',
      totalMinor: 104000,
    });

    const detail = await shop.tenant.agent.get(`/api/s/orders/${orderId}`);
    expect(detail.status).toBe(200);
    expect(detail.body.data).toMatchObject({ tableLabel: 'T4', acceptedByName: expect.any(String) });
    expect(detail.body.data.payments).toHaveLength(1);
  });

  it('flags a table as stale when its last activity is older than the configured hours', async () => {
    const shop = await createShop();
    await acceptedOrder(shop);
    const sessionId = await openSessionId(shop.tableId);
    await testPool.query(
      `update orders set created_at = now() - interval '4 hours',
         accepted_at = now() - interval '4 hours' where table_session_id = $1`,
      [sessionId],
    );
    await testPool.query(
      "update table_sessions set opened_at = now() - interval '4 hours' where id = $1",
      [sessionId],
    );

    const floor = await shop.tenant.agent.get('/api/s/floor');
    expect(floor.status).toBe(200);
    expect(floor.body.data.tables[0]).toMatchObject({ state: 'occupied', stale: true });
  });
});
