import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { pool } from '../src/db/pool.js';
import { resetLoginRateLimiter } from '../src/modules/auth/login-limiter.js';
import { createOwner } from '../scripts/create-owner.js';
import { resetOwnerPassword } from '../scripts/reset-owner-password.js';
import { createAuthUser, loginAgent } from './auth-fixtures.js';
import { resetDb, testPool } from './db.js';
import { createBrand, createBranch } from './fixtures.js';

afterAll(async () => {
  await pool.end();
});

beforeEach(async () => {
  await resetDb();
  resetLoginRateLimiter();
});

describe('create-owner script', () => {
  it('creates an owner with a hashed temporary password, every branch and an audit row', async () => {
    const brandId = await createBrand();
    const branchId = await createBranch(brandId);

    const created = await createOwner({
      email: 'owner@pulse.pk',
      name: 'Pulse Owner',
      password: 'temporary-password',
    });

    const { rows } = await testPool.query<{
      role: string;
      must_change_password: boolean;
      password_hash: string;
    }>('select role, must_change_password, password_hash from users where id = $1', [
      created.userId,
    ]);
    expect(rows[0]!.role).toBe('owner');
    expect(rows[0]!.must_change_password).toBe(true);
    expect(rows[0]!.password_hash).toMatch(/^\$argon2id\$/);
    expect(rows[0]!.password_hash).not.toContain('temporary-password');

    const branches = await testPool.query(
      'select branch_id from user_branches where user_id = $1',
      [created.userId],
    );
    expect(branches.rows).toEqual([{ branch_id: branchId }]);

    const audit = await testPool.query(
      "select action from audit_log where entity_id = $1 order by id",
      [created.userId],
    );
    expect(audit.rows).toEqual([{ action: 'user.created' }]);

    const login = await loginAgent('owner@pulse.pk', 'temporary-password');
    expect(login.response.status).toBe(200);
    expect(login.response.body.data.user.mustChangePassword).toBe(true);
  });

  it('refuses a duplicate email', async () => {
    const brandId = await createBrand();
    await createBranch(brandId);

    await createOwner({ email: 'owner@pulse.pk', name: 'One', password: 'temporary-password' });
    await expect(
      createOwner({ email: 'OWNER@pulse.pk', name: 'Two', password: 'temporary-password' }),
    ).rejects.toThrow(/already exists/);
  });

  it('requires a brand to exist', async () => {
    await expect(
      createOwner({ email: 'owner@pulse.pk', name: 'One', password: 'temporary-password' }),
    ).rejects.toThrow(/brand/i);
  });
});

describe('reset-owner-password script', () => {
  it('sets a temporary password, forces a change and revokes every session', async () => {
    const brandId = await createBrand();
    await createBranch(brandId);
    const created = await createOwner({
      email: 'owner@pulse.pk',
      name: 'Pulse Owner',
      password: 'old-password-123',
    });
    const { agent } = await loginAgent('owner@pulse.pk', 'old-password-123');

    const reset = await resetOwnerPassword({
      email: 'owner@pulse.pk',
      password: 'reset-password-456',
    });
    expect(reset.userId).toBe(created.userId);

    expect((await agent.get('/api/s/auth/me')).status).toBe(401);

    const oldLogin = await loginAgent('owner@pulse.pk', 'old-password-123');
    expect(oldLogin.response.status).toBe(401);

    const newLogin = await loginAgent('owner@pulse.pk', 'reset-password-456');
    expect(newLogin.response.status).toBe(200);
    expect(newLogin.response.body.data.user.mustChangePassword).toBe(true);

    const audit = await testPool.query(
      "select action from audit_log where entity_id = $1 order by id",
      [created.userId],
    );
    expect(audit.rows.map((row: { action: string }) => row.action)).toContain(
      'user.password_reset',
    );
  });

  it('refuses an account that is not an owner', async () => {
    const brandId = await createBrand();
    await createBranch(brandId);
    const manager = await createAuthUser({ brandId, role: 'manager' });

    await expect(resetOwnerPassword({ email: manager.email })).rejects.toThrow(/No owner/);
  });
});
