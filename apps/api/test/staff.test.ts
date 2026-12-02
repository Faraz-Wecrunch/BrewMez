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

async function createStaff(tenant: Tenant, body: Record<string, unknown>) {
  return authed(tenant).post('/api/a/users').send(body);
}

describe('admin staff', () => {
  it('requires staff.manage_basic', async () => {
    expect((await request(app).get('/api/a/users')).status).toBe(401);

    for (const role of ['floor', 'bar', 'kitchen'] as const) {
      const tenant = await createTenant(role);
      expect((await tenant.agent.get('/api/a/users')).status).toBe(403);
    }
  });

  it('creates a floor account with a one-time temporary password and every branch', async () => {
    const owner = await createTenant('owner');
    const created = await createStaff(owner, {
      email: 'ali@pulse.local',
      name: 'Ali Raza',
      role: 'floor',
    });

    expect(created.status).toBe(201);
    const { user, temporaryPassword } = created.body.data;
    expect(user).toMatchObject({
      email: 'ali@pulse.local',
      name: 'Ali Raza',
      role: 'floor',
      active: true,
      mustChangePassword: true,
      lastLoginAt: null,
    });
    expect(temporaryPassword).toHaveLength(16);
    expect(JSON.stringify(created.body)).not.toContain('argon2');

    const { rows } = await testPool.query('select 1 from user_branches where user_id = $1', [
      user.id,
    ]);
    expect(rows).toHaveLength(1);

    const { agent, response } = await loginAgent(user.email, temporaryPassword);
    expect(response.status).toBe(200);
    expect(response.body.data.user.mustChangePassword).toBe(true);

    const blocked = await agent.get('/api/s/availability');
    expect(blocked.status).toBe(403);
    expect(blocked.body.error.code).toBe('password_change_required');
  });

  it('rejects a duplicate email and an unknown role', async () => {
    const owner = await createTenant('owner');
    const body = { email: 'dup@pulse.local', name: 'Dup', role: 'floor' };
    expect((await createStaff(owner, body)).status).toBe(201);

    const duplicate = await createStaff(owner, body);
    expect(duplicate.status).toBe(400);
    expect(duplicate.body.error.fields.email).toBeDefined();

    const badRole = await createStaff(owner, { ...body, email: 'x@pulse.local', role: 'boss' });
    expect(badRole.status).toBe(400);
  });

  it('lets a manager create floor staff but not managers or owners', async () => {
    const manager = await createTenant('manager');
    expect((await createStaff(manager, { email: 'f@pulse.local', name: 'F', role: 'floor' })).status).toBe(
      201,
    );

    for (const role of ['manager', 'owner'] as const) {
      const response = await createStaff(manager, { email: `${role}@pulse.local`, name: role, role });
      expect(response.status).toBe(403);
    }
  });

  it('only the owner touches an owner or manager, and nobody changes their own role', async () => {
    const owner = await createTenant('owner');
    const manager = await createTenant('manager');
    const otherManager = await createAuthUser({
      brandId: manager.brandId,
      branchIds: [manager.branchId],
      role: 'manager',
    });

    expect(
      (await authed(manager).patch(`/api/a/users/${otherManager.id}`).send({ active: false }))
        .status,
    ).toBe(403);

    const created = await createStaff(owner, {
      email: 'promoted@pulse.local',
      name: 'Promoted',
      role: 'manager',
    });
    const promoted = await authed(owner)
      .patch(`/api/a/users/${created.body.data.user.id}`)
      .send({ role: 'owner' });
    expect(promoted.status).toBe(200);
    expect(promoted.body.data.role).toBe('owner');

    const demoteSelf = await authed(owner).patch(`/api/a/users/${owner.userId}`).send({ role: 'floor' });
    expect(demoteSelf.status).toBe(400);

    const deactivateSelf = await authed(owner)
      .patch(`/api/a/users/${owner.userId}`)
      .send({ active: false });
    expect(deactivateSelf.status).toBe(400);
  });

  it('deactivating a user blocks their login and their live session', async () => {
    const owner = await createTenant('owner');
    const staff = await createStaff(owner, { email: 'b@pulse.local', name: 'B', role: 'bar' });
    const { agent } = await loginAgent(staff.body.data.user.email, staff.body.data.temporaryPassword);

    const deactivated = await authed(owner)
      .patch(`/api/a/users/${staff.body.data.user.id}`)
      .send({ active: false });
    expect(deactivated.status).toBe(200);

    // authenticate() only loads active users, so the live session stops working at once.
    expect((await agent.get('/api/s/availability')).status).toBe(401);
  });

  it('reset-password and revoke-sessions are owner only', async () => {
    const owner = await createTenant('owner');
    const manager = await createTenant('manager');
    const created = await createStaff(owner, { email: 'r@pulse.local', name: 'R', role: 'floor' });
    const userId = created.body.data.user.id as string;
    const { agent } = await loginAgent(created.body.data.user.email, created.body.data.temporaryPassword);

    expect(
      (await authed(manager).post(`/api/a/users/${userId}/reset-password`)).status,
    ).toBe(403);
    expect(
      (await authed(manager).post(`/api/a/users/${userId}/revoke-sessions`)).status,
    ).toBe(403);

    const reset = await authed(owner).post(`/api/a/users/${userId}/reset-password`);
    expect(reset.status).toBe(200);
    expect(reset.body.data.temporaryPassword).toHaveLength(16);

    const oldSession = await agent.get('/api/s/auth/me');
    expect(oldSession.status).toBe(401);

    const oldPassword = await loginAgent(created.body.data.user.email, created.body.data.temporaryPassword);
    expect(oldPassword.response.status).toBe(401);

    const newPassword = await loginAgent(
      created.body.data.user.email,
      reset.body.data.temporaryPassword,
    );
    expect(newPassword.response.status).toBe(200);
    expect(newPassword.response.body.data.user.mustChangePassword).toBe(true);

    const revoked = await authed(owner).post(`/api/a/users/${userId}/revoke-sessions`);
    expect(revoked.status).toBe(200);
    expect((await newPassword.agent.get('/api/s/auth/me')).status).toBe(401);
  });

  it('never exposes another brand’s staff', async () => {
    const first = await createTenant('owner');
    const second = await createTenant('owner');
    const created = await createStaff(first, { email: 'x@pulse.local', name: 'X', role: 'floor' });
    const userId = created.body.data.user.id as string;

    const listed = await second.agent.get('/api/a/users');
    expect(listed.body.data.map((user: { id: string }) => user.id)).not.toContain(userId);

    expect(
      (await authed(second).patch(`/api/a/users/${userId}`).send({ active: false })).status,
    ).toBe(404);
    expect((await authed(second).post(`/api/a/users/${userId}/reset-password`)).status).toBe(404);
    expect((await authed(second).post(`/api/a/users/${userId}/revoke-sessions`)).status).toBe(404);
  });

  it('lists the owner with its last login time', async () => {
    const owner = await createTenant('owner');
    const listed = await owner.agent.get('/api/a/users');
    expect(listed.body.data).toHaveLength(1);
    expect(listed.body.data[0].lastLoginAt).toEqual(expect.any(String));
  });
});
