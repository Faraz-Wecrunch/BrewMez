import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { pool } from '../src/db/pool.js';
import { resetLoginRateLimiter } from '../src/modules/auth/login-limiter.js';
import { CSRF_HEADERS, createTenant } from './auth-fixtures.js';
import { resetDb, testPool } from './db.js';
import { createItem } from './fixtures.js';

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
});
