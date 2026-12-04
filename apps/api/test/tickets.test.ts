import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { Station } from '@brewmez/shared';
import { app } from '../src/app.js';
import { pool } from '../src/db/pool.js';
import { resetLoginRateLimiter } from '../src/modules/auth/login-limiter.js';
import { clearHub } from '../src/realtime/hub.js';
import {
  CSRF_HEADERS,
  createAuthUser,
  createTenant,
  loginAgent,
  type Tenant,
} from './auth-fixtures.js';
import { resetDb, testPool } from './db.js';
import { createTable } from './fixtures.js';

afterAll(async () => {
  await pool.end();
});

beforeEach(async () => {
  await resetDb();
  resetLoginRateLimiter();
  clearHub();
});

async function createStationItem(
  brandId: string,
  station: Station,
  name: string,
): Promise<{ itemId: string; sizeId: string }> {
  const category = await testPool.query<{ id: string }>(
    'insert into categories (brand_id, name, station) values ($1, $2, $3) returning id',
    [brandId, `${station} ${name}`, station],
  );
  const item = await testPool.query<{ id: string }>(
    'insert into items (brand_id, category_id, name) values ($1, $2, $3) returning id',
    [brandId, category.rows[0]!.id, name],
  );
  const size = await testPool.query<{ id: string }>(
    `insert into item_sizes (brand_id, item_id, name, price_minor, is_default)
     values ($1, $2, 'Regular', 30000, true) returning id`,
    [brandId, item.rows[0]!.id],
  );
  return { itemId: item.rows[0]!.id, sizeId: size.rows[0]!.id };
}

interface Shop {
  floor: Tenant;
  bar: ReturnType<typeof request.agent>;
  kitchen: ReturnType<typeof request.agent>;
  orderId: string;
}

/** An accepted order with one bar line and one kitchen line, so two tickets exist. */
async function acceptedOrder(): Promise<Shop> {
  const floor = await createTenant('floor');
  const tableId = await createTable(floor.brandId, floor.branchId, 'T7');
  const barItem = await createStationItem(floor.brandId, 'bar', 'Latte');
  const kitchenItem = await createStationItem(floor.brandId, 'kitchen', 'Croissant');

  const barUser = await createAuthUser({
    brandId: floor.brandId,
    branchIds: [floor.branchId],
    role: 'bar',
  });
  const kitchenUser = await createAuthUser({
    brandId: floor.brandId,
    branchIds: [floor.branchId],
    role: 'kitchen',
  });

  const qr = await testPool.query<{ qr_token: string }>(
    'select qr_token from dining_tables where id = $1',
    [tableId],
  );
  const session = await request(app)
    .post('/api/c/session')
    .set(CSRF_HEADERS)
    .send({ qrToken: qr.rows[0]!.qr_token, clientDeviceId: 'device-tickets-1' });
  const cookie = (session.headers['set-cookie']?.[0] ?? '').split(';')[0]!;

  const order = await request(app)
    .post('/api/c/orders')
    .set(CSRF_HEADERS)
    .set('cookie', cookie)
    .set('idempotency-key', 'tickets-order-1')
    .send({
      items: [
        { itemId: barItem.itemId, sizeId: barItem.sizeId, quantity: 1, optionIds: [] },
        { itemId: kitchenItem.itemId, sizeId: kitchenItem.sizeId, quantity: 2, optionIds: [] },
      ],
      paymentPref: 'table',
    });
  expect(order.status).toBe(201);

  const accepted = await floor.agent
    .post(`/api/s/orders/${order.body.data.id}/accept`)
    .set(CSRF_HEADERS);
  expect(accepted.status).toBe(200);

  const barLogin = await loginAgent(barUser.email);
  const kitchenLogin = await loginAgent(kitchenUser.email);

  return {
    floor,
    bar: barLogin.agent,
    kitchen: kitchenLogin.agent,
    orderId: order.body.data.id as string,
  };
}

interface TicketView {
  id: string;
  orderId: string;
  station: Station;
  status: string;
  shortCode: string;
  tableLabel: string;
  minutesWaiting: number;
  items: { quantity: number; itemName: string; sizeName: string; options: string[] }[];
}

describe('station tickets (8.2 and 7.4)', () => {
  it('lists each station its own new ticket with lines and details', async () => {
    const shop = await acceptedOrder();

    const barTickets = await shop.bar.get('/api/s/tickets');
    expect(barTickets.status).toBe(200);
    const bar = barTickets.body.data as TicketView[];
    expect(bar).toHaveLength(1);
    expect(bar[0]).toMatchObject({
      orderId: shop.orderId,
      station: 'bar',
      status: 'new',
      tableLabel: 'T7',
    });
    expect(bar[0]!.shortCode.startsWith('#')).toBe(true);
    expect(bar[0]!.minutesWaiting).toBeGreaterThanOrEqual(0);
    expect(bar[0]!.items).toMatchObject([{ quantity: 1, itemName: 'Latte', sizeName: 'Regular' }]);

    const kitchenTickets = await shop.kitchen.get('/api/s/tickets');
    const kitchen = kitchenTickets.body.data as TicketView[];
    expect(kitchen).toHaveLength(1);
    expect(kitchen[0]!.station).toBe('kitchen');
    expect(kitchen[0]!.items).toMatchObject([{ quantity: 2, itemName: 'Croissant' }]);

    // Passing the other station does not widen a station role.
    const forced = await shop.bar.get('/api/s/tickets?station=kitchen');
    expect((forced.body.data as TicketView[]).map((ticket) => ticket.station)).toEqual(['bar']);

    // Floor sees both stations unless it asks for one.
    const floorAll = await shop.floor.agent.get('/api/s/tickets');
    expect((floorAll.body.data as TicketView[]).map((ticket) => ticket.station).sort()).toEqual([
      'bar',
      'kitchen',
    ]);
    const floorBar = await shop.floor.agent.get('/api/s/tickets?station=bar');
    expect((floorBar.body.data as TicketView[]).map((ticket) => ticket.station)).toEqual(['bar']);
  });

  it('moves new to preparing to ready, and completes the order on the last served ticket', async () => {
    const shop = await acceptedOrder();
    const bar = (await shop.bar.get('/api/s/tickets')).body.data as TicketView[];
    const kitchen = (await shop.kitchen.get('/api/s/tickets')).body.data as TicketView[];

    const started = await shop.bar
      .post(`/api/s/tickets/${bar[0]!.id}/status`)
      .set(CSRF_HEADERS)
      .send({ to: 'preparing' });
    expect(started.status).toBe(200);
    expect(started.body.data.status).toBe('preparing');

    const ready = await shop.bar
      .post(`/api/s/tickets/${bar[0]!.id}/status`)
      .set(CSRF_HEADERS)
      .send({ to: 'ready' });
    expect(ready.status).toBe(200);
    expect(ready.body.data.status).toBe('ready');

    const servedBar = await shop.floor.agent
      .post(`/api/s/tickets/${bar[0]!.id}/status`)
      .set(CSRF_HEADERS)
      .send({ to: 'served' });
    expect(servedBar.status).toBe(200);
    expect(servedBar.body.data.status).toBe('served');

    const stillAccepted = await shop.floor.agent.get(`/api/s/orders/${shop.orderId}`);
    expect(stillAccepted.body.data.status).toBe('accepted');

    // Kitchen goes straight from new to ready (7.4), then floor serves it.
    const kitchenReady = await shop.kitchen
      .post(`/api/s/tickets/${kitchen[0]!.id}/status`)
      .set(CSRF_HEADERS)
      .send({ to: 'ready' });
    expect(kitchenReady.status).toBe(200);
    const servedKitchen = await shop.floor.agent
      .post(`/api/s/tickets/${kitchen[0]!.id}/status`)
      .set(CSRF_HEADERS)
      .send({ to: 'served' });
    expect(servedKitchen.status).toBe(200);

    const completed = await shop.floor.agent.get(`/api/s/orders/${shop.orderId}`);
    expect(completed.body.data.status).toBe('completed');

    expect((await shop.floor.agent.get('/api/s/tickets')).body.data).toEqual([]);
    expect((await shop.bar.get('/api/s/tickets')).body.data).toEqual([]);
  });

  it('refuses backward, repeated and cross-role moves', async () => {
    const shop = await acceptedOrder();
    const bar = (await shop.bar.get('/api/s/tickets')).body.data as TicketView[];
    const kitchen = (await shop.kitchen.get('/api/s/tickets')).body.data as TicketView[];

    // Floor does not prepare.
    const floorPrepare = await shop.floor.agent
      .post(`/api/s/tickets/${bar[0]!.id}/status`)
      .set(CSRF_HEADERS)
      .send({ to: 'preparing' });
    expect(floorPrepare.status).toBe(403);

    // Bar does not serve.
    const barServe = await shop.bar
      .post(`/api/s/tickets/${bar[0]!.id}/status`)
      .set(CSRF_HEADERS)
      .send({ to: 'served' });
    expect(barServe.status).toBe(403);

    // Bar does not touch a kitchen ticket.
    const crossStation = await shop.bar
      .post(`/api/s/tickets/${kitchen[0]!.id}/status`)
      .set(CSRF_HEADERS)
      .send({ to: 'preparing' });
    expect(crossStation.status).toBe(403);

    // Floor only serves a ready ticket.
    const earlyServe = await shop.floor.agent
      .post(`/api/s/tickets/${bar[0]!.id}/status`)
      .set(CSRF_HEADERS)
      .send({ to: 'served' });
    expect(earlyServe.status).toBe(409);
    expect(earlyServe.body.error.code).toBe('invalid_transition');

    await shop.bar
      .post(`/api/s/tickets/${bar[0]!.id}/status`)
      .set(CSRF_HEADERS)
      .send({ to: 'preparing' });
    const backward = await shop.bar
      .post(`/api/s/tickets/${bar[0]!.id}/status`)
      .set(CSRF_HEADERS)
      .send({ to: 'preparing' });
    expect(backward.status).toBe(409);

    const badBody = await shop.bar
      .post(`/api/s/tickets/${bar[0]!.id}/status`)
      .set(CSRF_HEADERS)
      .send({ to: 'cancelled' });
    expect(badBody.status).toBe(400);
    expect(badBody.body.error.code).toBe('validation_failed');
  });

  it('returns not_found for unknown ticket ids', async () => {
    const shop = await acceptedOrder();
    const bar = (await shop.bar.get('/api/s/tickets')).body.data as TicketView[];

    const missing = await shop.bar
      .post('/api/s/tickets/00000000-0000-4000-8000-000000000000/status')
      .set(CSRF_HEADERS)
      .send({ to: 'preparing' });
    expect(missing.status).toBe(404);

    const malformed = await shop.bar
      .post('/api/s/tickets/not-a-uuid/status')
      .set(CSRF_HEADERS)
      .send({ to: 'preparing' });
    expect(malformed.status).toBe(404);

    // The successful move above did not happen, so the ticket is still new.
    expect((await shop.bar.get('/api/s/tickets')).body.data).toHaveLength(1);
    expect(bar[0]!.status).toBe('new');
  });
});
