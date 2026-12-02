import type { CustomerMenu } from '@brewmez/shared';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { app } from '../src/app.js';
import { pool } from '../src/db/pool.js';
import { resetSessionRateLimiter } from '../src/modules/customer/session-limiter.js';
import { CSRF_HEADERS } from './auth-fixtures.js';
import { resetDb, testPool } from './db.js';
import { createBrand, createBranch, createItem } from './fixtures.js';

afterAll(async () => {
  await pool.end();
});

beforeEach(async () => {
  await resetDb();
  resetSessionRateLimiter();
});

interface Shop {
  brandId: string;
  branchId: string;
  tableId: string;
  qrToken: string;
}

async function createShop(): Promise<Shop> {
  const brandId = await createBrand();
  const branchId = await createBranch(brandId);
  const qrToken = `qr-${brandId}`;
  const { rows } = await testPool.query<{ id: string }>(
    `insert into dining_tables (brand_id, branch_id, label, qr_token)
     values ($1, $2, 'T4', $3) returning id`,
    [brandId, branchId, qrToken],
  );
  return { brandId, branchId, tableId: rows[0]!.id, qrToken };
}

async function startSession(qrToken: string, clientDeviceId = 'device-12345678') {
  const response = await request(app)
    .post('/api/c/session')
    .set(CSRF_HEADERS)
    .send({ qrToken, clientDeviceId });
  const cookie = (response.headers['set-cookie']?.[0] ?? '').split(';')[0] ?? '';
  return { response, cookie };
}

function menuOf(cookie: string) {
  return request(app).get('/api/c/menu').set('cookie', cookie);
}

describe('customer device session', () => {
  it('rejects an unknown or inactive QR token with table_not_found', async () => {
    const shop = await createShop();

    const unknown = await request(app)
      .post('/api/c/session')
      .set(CSRF_HEADERS)
      .send({ qrToken: 'nope', clientDeviceId: 'device-12345678' });
    expect(unknown.status).toBe(404);
    expect(unknown.body.error.code).toBe('table_not_found');

    await testPool.query('update dining_tables set active = false where id = $1', [shop.tableId]);
    const inactive = await request(app)
      .post('/api/c/session')
      .set(CSRF_HEADERS)
      .send({ qrToken: shop.qrToken, clientDeviceId: 'device-12345678' });
    expect(inactive.status).toBe(404);
    expect(inactive.body.error.code).toBe('table_not_found');
  });

  it('refuses a blocked device and validates the body', async () => {
    const shop = await createShop();
    await testPool.query(
      `insert into blocked_devices (brand_id, branch_id, client_device_id)
       values ($1, $2, 'device-12345678')`,
      [shop.brandId, shop.branchId],
    );

    const blocked = await startSession(shop.qrToken);
    expect(blocked.response.status).toBe(403);
    expect(blocked.response.body.error.code).toBe('device_blocked');

    const invalid = await request(app)
      .post('/api/c/session')
      .set(CSRF_HEADERS)
      .send({ qrToken: shop.qrToken });
    expect(invalid.status).toBe(400);
  });

  it('creates a session with the ds cookie scoped to /api/c', async () => {
    const shop = await createShop();
    const { response } = await startSession(shop.qrToken);

    expect(response.status).toBe(200);
    expect(response.body.data).toMatchObject({
      brand: { name: 'Test Brand', logoUrl: null, primaryColor: '#1f2937', showPoweredBy: true },
      branchName: 'Test Branch',
      tableLabel: 'T4',
      currency: 'PKR',
      ordering: { open: true, reason: 'none', message: '' },
    });

    const cookie = (response.headers['set-cookie']?.[0] ?? '') as string;
    expect(cookie).toContain('ds=');
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Lax');
    expect(cookie).toContain('Path=/api/c');

    const { rows } = await testPool.query<{ count: number }>(
      'select count(*)::int as count from device_sessions',
    );
    expect(rows[0]!.count).toBe(1);
  });

  it('reuses a live session for the same table and creates a new one for another table', async () => {
    const shop = await createShop();
    const first = await startSession(shop.qrToken);
    expect(first.response.status).toBe(200);

    const again = await request(app)
      .post('/api/c/session')
      .set(CSRF_HEADERS)
      .set('cookie', first.cookie)
      .send({ qrToken: shop.qrToken, clientDeviceId: 'device-12345678' });
    expect(again.status).toBe(200);
    expect(again.headers['set-cookie']).toBeUndefined();

    const { rows: one } = await testPool.query<{ count: number }>(
      'select count(*)::int as count from device_sessions',
    );
    expect(one[0]!.count).toBe(1);

    const { rows: tables } = await testPool.query<{ qr_token: string }>(
      `insert into dining_tables (brand_id, branch_id, label, qr_token)
       values ($1, $2, 'T5', $3) returning qr_token`,
      [shop.brandId, shop.branchId, `qr-other-${shop.brandId}`],
    );
    const other = await startSession(tables[0]!.qr_token);
    expect(other.response.status).toBe(200);

    const { rows: two } = await testPool.query<{ count: number }>(
      'select count(*)::int as count from device_sessions',
    );
    expect(two[0]!.count).toBe(2);
  });

  it('limits session creates per branch and IP', async () => {
    const shop = await createShop();
    await testPool.query(
      `insert into branch_settings (branch_id, session_creates_per_ip_hour)
       values ($1, 1)
       on conflict (branch_id) do update set session_creates_per_ip_hour = 1`,
      [shop.branchId],
    );

    expect((await startSession(shop.qrToken)).response.status).toBe(200);
    const limited = await startSession(shop.qrToken, 'device-87654321');
    expect(limited.response.status).toBe(429);
    expect(limited.response.body.error.code).toBe('rate_limited');
    expect(Number(limited.response.headers['retry-after'])).toBeGreaterThan(0);
  });
});

describe('customer menu', () => {
  it('needs the ds cookie and rejects expired or revoked sessions', async () => {
    const shop = await createShop();
    const { cookie } = await startSession(shop.qrToken);

    expect((await request(app).get('/api/c/menu')).status).toBe(401);
    expect((await menuOf('ds=not-a-real-token')).body.error.code).toBe('session_expired');
    expect((await menuOf(cookie)).status).toBe(200);

    await testPool.query(
      "update device_sessions set hard_expires_at = now() - interval '1 minute'",
    );
    const expired = await menuOf(cookie);
    expect(expired.status).toBe(401);
    expect(expired.body.error.code).toBe('session_expired');

    await testPool.query(
      "update device_sessions set hard_expires_at = now() + interval '4 hours', revoked_at = now()",
    );
    expect((await menuOf(cookie)).body.error.code).toBe('session_expired');
  });

  it('returns the branch menu with sizes, option groups and availability', async () => {
    const shop = await createShop();
    const { categoryId, itemId, sizeId } = await createItem(shop.brandId);

    const group = await testPool.query<{ id: string }>(
      "insert into option_groups (brand_id, name, min_select, max_select) values ($1, 'Milk', 0, 1) returning id",
      [shop.brandId],
    );
    const groupId = group.rows[0]!.id;
    const option = await testPool.query<{ id: string }>(
      `insert into options (brand_id, group_id, name, price_delta_minor)
       values ($1, $2, 'Oat Milk', 50000) returning id`,
      [shop.brandId, groupId],
    );
    const optionId = option.rows[0]!.id;
    const retiredOption = await testPool.query<{ id: string }>(
      `insert into options (brand_id, group_id, name, price_delta_minor, active)
       values ($1, $2, 'Soy Milk', 50000, false) returning id`,
      [shop.brandId, groupId],
    );
    await testPool.query(
      `insert into item_option_groups (item_id, group_id, sort_order) values ($1, $2, 0)`,
      [itemId, groupId],
    );

    const retiredItem = await testPool.query<{ id: string }>(
      `insert into items (brand_id, category_id, name, active) values ($1, $2, 'Retired', false) returning id`,
      [shop.brandId, categoryId],
    );
    await testPool.query(
      `insert into item_sizes (brand_id, item_id, name, price_minor, is_default)
       values ($1, $2, 'Regular', 50000, true)`,
      [shop.brandId, retiredItem.rows[0]!.id],
    );

    await testPool.query(
      `insert into branch_item_availability (branch_id, item_id, available) values ($1, $2, false)`,
      [shop.branchId, itemId],
    );
    await testPool.query(
      `insert into branch_option_availability (branch_id, option_id, available) values ($1, $2, false)`,
      [shop.branchId, optionId],
    );

    const { cookie } = await startSession(shop.qrToken);
    const response = await menuOf(cookie);
    expect(response.status).toBe(200);

    const menu = response.body.data as CustomerMenu;
    expect(menu.currency).toBe('PKR');
    expect(menu.categories).toHaveLength(1);
    const category = menu.categories[0]!;
    expect(category.name).toBe('Coffee');
    expect(category.items).toHaveLength(1);

    const item = category.items[0]!;
    expect(item).toMatchObject({ id: itemId, name: 'Latte', available: false });
    expect(item.sizes).toEqual([
      { id: sizeId, name: 'Regular', priceMinor: 52000, isDefault: true },
    ]);
    expect(item.optionGroups).toHaveLength(1);
    expect(item.optionGroups[0]!.options).toEqual([
      { id: optionId, name: 'Oat Milk', priceDeltaMinor: 50000, available: false },
    ]);
    expect(retiredOption.rows[0]!.id).not.toBe(optionId);
  });

  it('answers 304 for a matching ETag and changes it after a price edit', async () => {
    const shop = await createShop();
    const { sizeId } = await createItem(shop.brandId);
    const { cookie } = await startSession(shop.qrToken);

    const first = await menuOf(cookie);
    const etag = first.headers.etag as string;
    expect(etag).toMatch(/^".+"$/);

    const cached = await request(app)
      .get('/api/c/menu')
      .set('cookie', cookie)
      .set('if-none-match', etag);
    expect(cached.status).toBe(304);
    expect(cached.text).toBe('');

    await testPool.query('update item_sizes set price_minor = 60000 where id = $1', [sizeId]);
    const changed = await request(app)
      .get('/api/c/menu')
      .set('cookie', cookie)
      .set('if-none-match', etag);
    expect(changed.status).toBe(200);
    expect(changed.headers.etag).not.toBe(etag);
  });

  it('reports paused ordering in both session and menu', async () => {
    const shop = await createShop();
    await testPool.query('update branches set ordering_enabled = false where id = $1', [
      shop.branchId,
    ]);

    const { response, cookie } = await startSession(shop.qrToken);
    expect(response.body.data.ordering).toMatchObject({ open: false, reason: 'paused' });

    const menu = await menuOf(cookie);
    expect(menu.body.data.ordering).toMatchObject({ open: false, reason: 'paused' });
  });

  it('reports outside_hours when the branch clock is outside the schedule', async () => {
    const shop = await createShop();
    const local = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Karachi',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(new Date())
      .filter((part) => part.type === 'hour' || part.type === 'minute')
      .map((part) => Number(part.value));
    const hour = local[0]!;
    const pad = (value: number) => String(value).padStart(2, '0');
    const window = {
      open: `${pad((hour + 1) % 24)}:00`,
      close: `${pad((hour + 2) % 24)}:00`,
    };
    await testPool.query(
      `insert into branch_settings (branch_id, opening_hours) values ($1, $2)
       on conflict (branch_id) do update set opening_hours = excluded.opening_hours`,
      [
        shop.branchId,
        JSON.stringify({
          mon: window,
          tue: window,
          wed: window,
          thu: window,
          fri: window,
          sat: window,
          sun: window,
        }),
      ],
    );

    const { response } = await startSession(shop.qrToken);
    expect(response.body.data.ordering).toMatchObject({
      open: false,
      reason: 'outside_hours',
    });
  });
});
