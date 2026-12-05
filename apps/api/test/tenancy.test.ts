import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { app } from '../src/app.js';
import { pool } from '../src/db/pool.js';
import { resetLoginRateLimiter } from '../src/modules/auth/login-limiter.js';
import { CSRF_HEADERS, createTenant } from './auth-fixtures.js';
import { resetDb, testPool } from './db.js';
import { createItem, createTable } from './fixtures.js';

afterAll(async () => {
  await pool.end();
});

beforeEach(async () => {
  await resetDb();
  resetLoginRateLimiter();
});

// Cross-tenant harness (section 11.3). Every tenant-scoped route added later must add a
// probe here that tries to read and write the other brand's ids.
describe('tenant isolation', () => {
  it('builds two independent brands with their own staff sessions', async () => {
    const first = await createTenant('owner');
    const second = await createTenant('owner');

    expect(first.brandId).not.toBe(second.brandId);
    expect(first.branchId).not.toBe(second.branchId);

    const firstMe = await first.agent.get('/api/s/auth/me');
    const secondMe = await second.agent.get('/api/s/auth/me');

    expect(firstMe.body.data.brand.id).toBe(first.brandId);
    expect(secondMe.body.data.brand.id).toBe(second.brandId);
  });

  it('never returns a branch from another brand, even via a corrupt user_branches row', async () => {
    const first = await createTenant('owner');
    const second = await createTenant('owner');

    await testPool.query('insert into user_branches (user_id, branch_id) values ($1, $2)', [
      first.userId,
      second.branchId,
    ]);

    const response = await first.agent.get('/api/s/auth/me');
    expect(response.status).toBe(200);
    expect(response.body.data.branches).toEqual([{ id: first.branchId, name: 'Test Branch' }]);
  });

  it('a session cookie only ever resolves to its own user', async () => {
    const first = await createTenant('owner');
    const second = await createTenant('owner');

    const response = await first.agent.get('/api/s/auth/me');
    expect(response.body.data.user.id).toBe(first.userId);
    expect(response.body.data.user.id).not.toBe(second.userId);
  });

  it('never touches another brand through menu or availability ids', async () => {
    const first = await createTenant('owner');
    const second = await createTenant('owner');
    const { itemId, sizeId } = await createItem(first.brandId);

    expect((await second.agent.get('/api/a/items')).body.data).toEqual([]);

    const priceEdit = await second.agent
      .patch(`/api/a/sizes/${sizeId}`)
      .set(CSRF_HEADERS)
      .send({ priceMinor: 1 });
    expect(priceEdit.status).toBe(404);

    const soldOut = await second.agent
      .post(`/api/s/items/${itemId}/availability`)
      .set(CSRF_HEADERS)
      .send({ available: false });
    expect(soldOut.status).toBe(404);

    expect((await second.agent.get('/api/s/availability')).body.data.items).toEqual([]);
  });

  it('never touches another brand through table, staff or settings ids', async () => {
    const first = await createTenant('owner');
    const second = await createTenant('owner');

    const table = await first.agent
      .post('/api/a/tables')
      .set(CSRF_HEADERS)
      .send({ label: 'T1' });
    const tableId = table.body.data.id as string;

    const staff = await first.agent
      .post('/api/a/users')
      .set(CSRF_HEADERS)
      .send({ email: 'cross@pulse.local', name: 'Cross', role: 'floor' });
    const staffId = staff.body.data.user.id as string;

    expect((await second.agent.get('/api/a/tables')).body.data).toEqual([]);
    expect((await second.agent.get(`/api/a/tables/${tableId}/qr.png`)).status).toBe(404);
    expect(
      (await second.agent.patch(`/api/a/users/${staffId}`).set(CSRF_HEADERS).send({ active: false }))
        .status,
    ).toBe(404);
    expect(
      (await second.agent.post(`/api/a/users/${staffId}/revoke-sessions`).set(CSRF_HEADERS)).status,
    ).toBe(404);

    // Settings are read from the session's own branch, never from the request.
    const settings = await second.agent.get('/api/a/branch-settings');
    expect(settings.body.data.branch.id).toBe(second.branchId);
    expect(settings.body.data.brand.id).toBe(second.brandId);
  });

  it('a device session only ever sees its own brand’s menu', async () => {
    const first = await createTenant('owner');
    const second = await createTenant('owner');
    const firstItem = await createItem(first.brandId);
    const secondItem = await createItem(second.brandId);
    const firstTable = await createTable(first.brandId, first.branchId, 'A1');
    const secondTable = await createTable(second.brandId, second.branchId, 'B1');

    const firstToken = await testPool.query<{ qr_token: string }>(
      'select qr_token from dining_tables where id = $1',
      [firstTable],
    );
    const secondToken = await testPool.query<{ qr_token: string }>(
      'select qr_token from dining_tables where id = $1',
      [secondTable],
    );

    const session = (qrToken: string) =>
      request(app)
        .post('/api/c/session')
        .set(CSRF_HEADERS)
        .send({ qrToken, clientDeviceId: `device-${qrToken.slice(0, 20)}` });

    const firstSession = await session(firstToken.rows[0]!.qr_token);
    const secondSession = await session(secondToken.rows[0]!.qr_token);
    expect(firstSession.status).toBe(200);
    expect(secondSession.status).toBe(200);

    const cookieOf = (response: request.Response) =>
      (response.headers['set-cookie']?.[0] ?? '').split(';')[0]!;
    const menu = async (response: request.Response) => {
      const cookie = cookieOf(response);
      return (await request(app).get('/api/c/menu').set('cookie', cookie)).body.data as {
        categories: { items: { id: string }[] }[];
      };
    };

    const itemIds = (data: { categories: { items: { id: string }[] }[] }) =>
      data.categories.flatMap((category) => category.items.map((item) => item.id));

    expect(itemIds(await menu(firstSession))).toEqual([firstItem.itemId]);
    expect(itemIds(await menu(secondSession))).toEqual([secondItem.itemId]);

    const firstCookie = cookieOf(firstSession);
    const secondCookie = cookieOf(secondSession);
    const body = (item: { itemId: string; sizeId: string }) => ({
      items: [{ itemId: item.itemId, sizeId: item.sizeId, quantity: 1, optionIds: [] }],
      paymentPref: 'table',
    });

    const firstOrder = await request(app)
      .post('/api/c/orders')
      .set(CSRF_HEADERS)
      .set('cookie', firstCookie)
      .set('idempotency-key', 'tenant-order')
      .send(body(firstItem));
    expect(firstOrder.status).toBe(201);

    const foreignRead = await request(app)
      .get(`/api/c/orders/${firstOrder.body.data.id}`)
      .set('cookie', secondCookie);
    expect(foreignRead.status).toBe(404);

    const foreignWrite = await request(app)
      .post('/api/c/orders')
      .set(CSRF_HEADERS)
      .set('cookie', secondCookie)
      .set('idempotency-key', 'tenant-order')
      .send(body(firstItem));
    expect(foreignWrite.status).toBe(422);
    expect(foreignWrite.body.error.code).toBe('item_invalid');
  });

  it('never accepts, reads or staff-orders across brands', async () => {
    const first = await createTenant('floor');
    const second = await createTenant('floor');
    const firstTable = await createTable(first.brandId, first.branchId, 'A1');
    const firstItem = await createItem(first.brandId);

    // A pending order on the first brand's table, placed by a customer.
    const qr = await testPool.query<{ qr_token: string }>(
      'select qr_token from dining_tables where id = $1',
      [firstTable],
    );
    const session = await request(app)
      .post('/api/c/session')
      .set(CSRF_HEADERS)
      .send({ qrToken: qr.rows[0]!.qr_token, clientDeviceId: 'device-tenant-1' });
    const cookie = (session.headers['set-cookie']?.[0] ?? '').split(';')[0]!;
    const order = await request(app)
      .post('/api/c/orders')
      .set(CSRF_HEADERS)
      .set('cookie', cookie)
      .set('idempotency-key', 'tenant-floor-1')
      .send({
        items: [{ itemId: firstItem.itemId, sizeId: firstItem.sizeId, quantity: 1, optionIds: [] }],
        paymentPref: 'table',
      });
    expect(order.status).toBe(201);
    const orderId = order.body.data.id as string;

    const foreignFloor = await second.agent.get('/api/s/floor');
    expect(foreignFloor.body.data.pending).toEqual([]);

    const foreignRead = await second.agent.get(`/api/s/orders/${orderId}`);
    expect(foreignRead.status).toBe(404);

    const foreignAccept = await second.agent
      .post(`/api/s/orders/${orderId}/accept`)
      .set(CSRF_HEADERS);
    expect(foreignAccept.status).toBe(404);

    // Tickets belong to the branch that accepted the order.
    const acceptedHere = await first.agent
      .post(`/api/s/orders/${orderId}/accept`)
      .set(CSRF_HEADERS);
    expect(acceptedHere.status).toBe(200);
    const firstTickets = await first.agent.get('/api/s/tickets');
    const ticketId = firstTickets.body.data[0]?.id as string | undefined;
    expect(ticketId).toBeTruthy();

    expect((await second.agent.get('/api/s/tickets')).body.data).toEqual([]);
    expect(
      (
        await second.agent
          .post(`/api/s/tickets/${ticketId}/status`)
          .set(CSRF_HEADERS)
          .send({ to: 'served' })
      ).status,
    ).toBe(404);

    const foreignStaffOrder = await second.agent
      .post('/api/s/orders')
      .set(CSRF_HEADERS)
      .set('idempotency-key', 'tenant-staff-1')
      .send({
        tableId: firstTable,
        items: [{ itemId: firstItem.itemId, sizeId: firstItem.sizeId, quantity: 1, optionIds: [] }],
        paymentPref: 'table',
      });
    expect(foreignStaffOrder.status).toBe(404);

    const foreignMenu = await second.agent.get('/api/s/menu');
    expect(
      foreignMenu.body.data.categories.flatMap((category: { items: { id: string }[] }) =>
        category.items.map((item) => item.id),
      ),
    ).not.toContain(firstItem.itemId);
  });

  it('blocks only devices in its own branch', async () => {
    const first = await createTenant('floor');
    const second = await createTenant('floor');
    const table = await createTable(first.brandId, first.branchId, 'A1');
    const qr = await testPool.query<{ qr_token: string }>(
      'select qr_token from dining_tables where id = $1',
      [table],
    );
    const clientDeviceId = 'device-tenant-block';
    const session = await request(app)
      .post('/api/c/session')
      .set(CSRF_HEADERS)
      .send({ qrToken: qr.rows[0]!.qr_token, clientDeviceId });
    expect(session.status).toBe(200);
    const cookie = (session.headers['set-cookie']?.[0] ?? '').split(';')[0]!;

    const blocked = await second.agent
      .post('/api/s/devices/block')
      .set(CSRF_HEADERS)
      .send({ clientDeviceId });
    expect(blocked.status).toBe(200);

    // The row lands in the second branch and the first device keeps working.
    expect(
      (
        await testPool.query('select 1 from blocked_devices where branch_id = $1', [
          first.branchId,
        ])
      ).rowCount,
    ).toBe(0);
    expect((await request(app).get('/api/c/menu').set('cookie', cookie)).status).toBe(200);
  });
});
