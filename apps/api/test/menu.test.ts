import type { StaffRole } from '@brewmez/shared';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { app } from '../src/app.js';
import { pool } from '../src/db/pool.js';
import { resetLoginRateLimiter } from '../src/modules/auth/login-limiter.js';
import {
  CSRF_HEADERS,
  createAuthUser,
  createTenant,
  loginAgent,
  type StaffAgent,
  type Tenant,
} from './auth-fixtures.js';
import { resetDb, testPool } from './db.js';

afterAll(async () => {
  await pool.end();
});

beforeEach(async () => {
  await resetDb();
  resetLoginRateLimiter();
});

function authed(tenant: Tenant) {
  return {
    get: (path: string) => tenant.agent.get(path),
    post: (path: string) => tenant.agent.post(path).set(CSRF_HEADERS),
    patch: (path: string) => tenant.agent.patch(path).set(CSRF_HEADERS),
  };
}

async function createCategory(tenant: Tenant, name = 'Hot Drinks', station = 'bar') {
  const response = await authed(tenant).post('/api/a/categories').send({ name, station });
  expect(response.status).toBe(201);
  return response.body.data as { id: string; name: string; station: string; active: boolean };
}

async function createItem(
  tenant: Tenant,
  categoryId: string,
  overrides: Record<string, unknown> = {},
) {
  const response = await authed(tenant)
    .post('/api/a/items')
    .send({
      name: 'Cappuccino',
      categoryId,
      sizes: [{ name: 'Regular', priceMinor: 68000 }],
      ...overrides,
    });
  expect(response.status).toBe(201);
  return response.body.data as {
    id: string;
    sizes: { id: string; name: string; priceMinor: number; isDefault: boolean }[];
    optionGroups: { id: string; name: string }[];
  };
}

async function createGroup(
  tenant: Tenant,
  body: Record<string, unknown> = { name: 'Milk', minSelect: 0, maxSelect: 1 },
) {
  const response = await authed(tenant).post('/api/a/option-groups').send(body);
  expect(response.status).toBe(201);
  return response.body.data as { id: string; name: string; options: { id: string }[] };
}

async function staffAgent(
  brandId: string,
  branchId: string,
  role: StaffRole,
): Promise<StaffAgent> {
  const user = await createAuthUser({ brandId, branchIds: [branchId], role });
  const { agent, response } = await loginAgent(user.email, user.password);
  expect(response.status).toBe(200);
  return agent;
}

describe('menu permissions and tenancy', () => {
  it('requires a staff session and the menu.edit permission', async () => {
    const response = await request(app).get('/api/a/categories');
    expect(response.status).toBe(401);

    const floor = await createTenant('floor');
    expect((await floor.agent.get('/api/a/items')).status).toBe(403);

    const bar = await createTenant('bar');
    expect((await bar.agent.get('/api/a/option-groups')).status).toBe(403);

    const manager = await createTenant('manager');
    expect((await manager.agent.get('/api/a/categories')).status).toBe(200);
  });

  it('keeps every menu route inside the brand', async () => {
    const first = await createTenant('owner');
    const second = await createTenant('owner');

    const category = await createCategory(first, 'First Only');
    const response = await authed(second)
      .patch(`/api/a/categories/${category.id}`)
      .send({ name: 'Hijacked' });
    expect(response.status).toBe(404);

    const hijackItem = await authed(second)
      .post('/api/a/items')
      .send({
        name: 'Stolen',
        categoryId: category.id,
        sizes: [{ name: 'Regular', priceMinor: 100 }],
      });
    expect(hijackItem.status).toBe(404);

    const list = await second.agent.get('/api/a/items');
    expect(list.body.data).toEqual([]);
  });
});

describe('categories', () => {
  it('creates, renames, reorders and deactivates categories', async () => {
    const tenant = await createTenant('owner');
    const first = await createCategory(tenant, 'Hot Drinks');
    const second = await createCategory(tenant, 'Desserts', 'kitchen');

    expect(first).toMatchObject({ name: 'Hot Drinks', station: 'bar', active: true });

    const renamed = await authed(tenant)
      .patch(`/api/a/categories/${first.id}`)
      .send({ name: 'Coffee', station: 'kitchen', active: false });
    expect(renamed.status).toBe(200);
    expect(renamed.body.data).toMatchObject({ name: 'Coffee', station: 'kitchen', active: false });

    const reordered = await authed(tenant)
      .post('/api/a/categories/reorder')
      .send({ ids: [second.id, first.id] });
    expect(reordered.status).toBe(200);
    expect(reordered.body.data.map((category: { id: string }) => category.id)).toEqual([
      second.id,
      first.id,
    ]);

    const unknown = await authed(tenant)
      .post('/api/a/categories/reorder')
      .send({ ids: [first.id, '00000000-0000-0000-0000-000000000000'] });
    expect(unknown.status).toBe(404);

    const empty = await authed(tenant).patch(`/api/a/categories/${first.id}`).send({});
    expect(empty.status).toBe(400);
    expect(empty.body.error.code).toBe('validation_failed');
  });
});

describe('items, sizes and price history', () => {
  it('creates an item with sizes, defaults the first, and lists it', async () => {
    const tenant = await createTenant('owner');
    const category = await createCategory(tenant);

    const item = await createItem(tenant, category.id, {
      sizes: [
        { name: 'Regular', priceMinor: 68000 },
        { name: 'Large', priceMinor: 78000 },
      ],
    });

    expect(item.sizes.map((size) => size.name)).toEqual(['Regular', 'Large']);
    expect(item.sizes[0]!.isDefault).toBe(true);
    expect(item.sizes[1]!.isDefault).toBe(false);

    const list = await tenant.agent.get('/api/a/items');
    expect(list.status).toBe(200);
    expect(list.body.data).toHaveLength(1);
    expect(list.body.data[0]).toMatchObject({ id: item.id, name: 'Cappuccino' });
  });

  it('rejects two default sizes and a category from another brand', async () => {
    const tenant = await createTenant('owner');
    const other = await createTenant('owner');
    const category = await createCategory(tenant);

    const twoDefaults = await authed(tenant)
      .post('/api/a/items')
      .send({
        name: 'Bad',
        categoryId: category.id,
        sizes: [
          { name: 'Regular', priceMinor: 100, isDefault: true },
          { name: 'Large', priceMinor: 200, isDefault: true },
        ],
      });
    expect(twoDefaults.status).toBe(400);
    expect(twoDefaults.body.error.fields.sizes).toBeDefined();

    const foreign = await authed(tenant)
      .post('/api/a/items')
      .send({
        name: 'Foreign',
        categoryId: (await createCategory(other)).id,
        sizes: [{ name: 'Regular', priceMinor: 100 }],
      });
    expect(foreign.status).toBe(404);
  });

  it('attaches option groups and updates item fields', async () => {
    const tenant = await createTenant('owner');
    const category = await createCategory(tenant);
    const group = await createGroup(tenant);
    const item = await createItem(tenant, category.id);

    const updated = await authed(tenant)
      .patch(`/api/a/items/${item.id}`)
      .send({
        description: 'Espresso and steamed milk',
        active: false,
        optionGroupIds: [group.id],
      });
    expect(updated.status).toBe(200);
    expect(updated.body.data.description).toBe('Espresso and steamed milk');
    expect(updated.body.data.active).toBe(false);
    expect(updated.body.data.optionGroups.map((entry: { id: string }) => entry.id)).toEqual([
      group.id,
    ]);
  });

  it('adds sizes, moves the default and writes price history plus audit on a price edit', async () => {
    const tenant = await createTenant('owner');
    const category = await createCategory(tenant);
    const item = await createItem(tenant, category.id);

    const added = await authed(tenant)
      .post(`/api/a/items/${item.id}/sizes`)
      .send({ name: 'Large', priceMinor: 78000, isDefault: true });
    expect(added.status).toBe(201);
    expect(added.body.data).toMatchObject({ name: 'Large', isDefault: true, sortOrder: 1 });

    const sizes = await testPool.query<{ name: string; is_default: boolean }>(
      'select name, is_default from item_sizes where item_id = $1 order by sort_order',
      [item.id],
    );
    expect(sizes.rows).toEqual([
      { name: 'Regular', is_default: false },
      { name: 'Large', is_default: true },
    ]);

    const smallSizeId = item.sizes[0]!.id;
    const changed = await authed(tenant)
      .patch(`/api/a/sizes/${smallSizeId}`)
      .send({ priceMinor: 70000, name: 'Small' });
    expect(changed.status).toBe(200);
    expect(changed.body.data).toMatchObject({ name: 'Small', priceMinor: 70000 });

    const history = await testPool.query<{
      old_price_minor: string;
      new_price_minor: string;
      changed_by: string;
    }>('select old_price_minor, new_price_minor, changed_by from price_history where item_size_id = $1', [
      smallSizeId,
    ]);
    expect(history.rows).toEqual([
      { old_price_minor: '68000', new_price_minor: '70000', changed_by: tenant.userId },
    ]);

    const audit = await testPool.query<{ action: string; meta: unknown }>(
      "select action, meta from audit_log where action = 'menu.price_changed'",
    );
    expect(audit.rows).toHaveLength(1);
    expect(audit.rows[0]!.action).toBe('menu.price_changed');

    const renameOnly = await authed(tenant)
      .patch(`/api/a/sizes/${smallSizeId}`)
      .send({ name: 'Regular' });
    expect(renameOnly.status).toBe(200);
    const after = await testPool.query('select 1 from price_history where item_size_id = $1', [
      smallSizeId,
    ]);
    expect(after.rowCount).toBe(1);
  });
});

describe('option groups and options', () => {
  it('creates and edits groups and options', async () => {
    const tenant = await createTenant('owner');
    const group = await createGroup(tenant);

    const option = await authed(tenant)
      .post(`/api/a/option-groups/${group.id}/options`)
      .send({ name: 'Oat Milk', priceDeltaMinor: 50000 });
    expect(option.status).toBe(201);
    expect(option.body.data).toMatchObject({ name: 'Oat Milk', priceDeltaMinor: 50000 });

    const updatedGroup = await authed(tenant)
      .patch(`/api/a/option-groups/${group.id}`)
      .send({ name: 'Milks', maxSelect: 2 });
    expect(updatedGroup.status).toBe(200);
    expect(updatedGroup.body.data).toMatchObject({ name: 'Milks', maxSelect: 2 });

    const badGroup = await authed(tenant)
      .post('/api/a/option-groups')
      .send({ name: 'Bad', minSelect: 3, maxSelect: 1 });
    expect(badGroup.status).toBe(400);

    const updatedOption = await authed(tenant)
      .patch(`/api/a/options/${option.body.data.id}`)
      .send({ name: 'Oat Mylk', priceDeltaMinor: 55000, active: false });
    expect(updatedOption.status).toBe(200);
    expect(updatedOption.body.data).toMatchObject({
      name: 'Oat Mylk',
      priceDeltaMinor: 55000,
      active: false,
    });

    const list = await tenant.agent.get('/api/a/option-groups');
    expect(list.body.data[0].options).toHaveLength(1);
  });
});

describe('availability', () => {
  it('toggles items and options for the branch and lists sold-out entries', async () => {
    const tenant = await createTenant('owner');
    const category = await createCategory(tenant);
    const group = await createGroup(tenant, { name: 'Milk', minSelect: 0, maxSelect: 1 });
    const option = await authed(tenant)
      .post(`/api/a/option-groups/${group.id}/options`)
      .send({ name: 'Oat Milk', priceDeltaMinor: 50000 });
    const item = await createItem(tenant, category.id, { name: 'Latte' });

    const bar = await staffAgent(tenant.brandId, tenant.branchId, 'bar');

    const itemToggle = await bar
      .post(`/api/s/items/${item.id}/availability`)
      .set(CSRF_HEADERS)
      .send({ available: false });
    expect(itemToggle.status).toBe(200);
    expect(itemToggle.body.data).toEqual({ id: item.id, available: false });

    const optionToggle = await bar
      .post(`/api/s/options/${option.body.data.id}/availability`)
      .set(CSRF_HEADERS)
      .send({ available: false });
    expect(optionToggle.status).toBe(200);

    const list = await bar.get('/api/s/availability?q=Latte');
    expect(list.status).toBe(200);
    expect(list.body.data.items).toEqual([
      {
        id: item.id,
        name: 'Latte',
        categoryName: category.name,
        active: true,
        available: false,
      },
    ]);
    expect(list.body.data.options).toHaveLength(0);

    const options = await bar.get('/api/s/availability?q=Oat');
    expect(options.body.data.options[0]).toMatchObject({
      name: 'Oat Milk',
      groupName: 'Milk',
      available: false,
    });

    const back = await bar
      .post(`/api/s/items/${item.id}/availability`)
      .set(CSRF_HEADERS)
      .send({ available: true });
    expect(back.body.data.available).toBe(true);

    const all = await bar.get('/api/s/availability');
    expect(all.body.data.items[0].available).toBe(true);
  });

  it('lets floor and kitchen toggle but rejects anonymous callers', async () => {
    const tenant = await createTenant('owner');
    const category = await createCategory(tenant);
    const item = await createItem(tenant, category.id);

    const anonymous = await request(app)
      .post(`/api/s/items/${item.id}/availability`)
      .set(CSRF_HEADERS)
      .send({ available: false });
    expect(anonymous.status).toBe(401);

    for (const role of ['floor', 'kitchen'] as const) {
      const agent = await staffAgent(tenant.brandId, tenant.branchId, role);
      const response = await agent
        .post(`/api/s/items/${item.id}/availability`)
        .set(CSRF_HEADERS)
        .send({ available: false });
      expect(response.status).toBe(200);
    }
  });
});
