import type { StaffRole } from '@brewmez/shared';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { app } from '../src/app.js';
import { pool } from '../src/db/pool.js';
import { resetLoginRateLimiter } from '../src/modules/auth/login-limiter.js';
import { CSRF_HEADERS, createTenant } from './auth-fixtures.js';
import { resetDb, testPool } from './db.js';
import { createDeviceSession, createTable } from './fixtures.js';

afterAll(async () => {
  await pool.end();
});

beforeEach(async () => {
  await resetDb();
  resetLoginRateLimiter();
});

async function tenantWithRole(role: StaffRole) {
  return createTenant(role);
}

describe('admin tables and QR codes', () => {
  it('requires a session and the tables.manage permission', async () => {
    expect((await request(app).get('/api/a/tables')).status).toBe(401);

    for (const role of ['floor', 'bar', 'kitchen'] as const) {
      const tenant = await tenantWithRole(role);
      expect((await tenant.agent.get('/api/a/tables')).status).toBe(403);
    }

    const manager = await tenantWithRole('manager');
    expect((await manager.agent.get('/api/a/tables')).status).toBe(200);
  });

  it('creates a table with a QR link that points at the customer route', async () => {
    const tenant = await tenantWithRole('owner');

    const created = await tenant.agent
      .post('/api/a/tables')
      .set(CSRF_HEADERS)
      .send({ label: 'T1' });

    expect(created.status).toBe(201);
    expect(created.body.data).toMatchObject({ label: 'T1', active: true });
    expect(created.body.data.qrUrl).toMatch(/^http:\/\/localhost:3000\/t\/[\w-]+$/);

    const listed = await tenant.agent.get('/api/a/tables');
    expect(listed.body.data).toHaveLength(1);
    expect(listed.body.data[0].id).toBe(created.body.data.id);
  });

  it('rejects a duplicate label, renames and deactivates', async () => {
    const tenant = await tenantWithRole('owner');
    const first = await tenant.agent.post('/api/a/tables').set(CSRF_HEADERS).send({ label: 'T1' });
    await tenant.agent.post('/api/a/tables').set(CSRF_HEADERS).send({ label: 'T2' });

    const duplicate = await tenant.agent
      .post('/api/a/tables')
      .set(CSRF_HEADERS)
      .send({ label: 'T1' });
    expect(duplicate.status).toBe(400);
    expect(duplicate.body.error.fields.label).toBeDefined();

    const renamed = await tenant.agent
      .patch(`/api/a/tables/${first.body.data.id}`)
      .set(CSRF_HEADERS)
      .send({ label: 'T9', active: false });
    expect(renamed.status).toBe(200);
    expect(renamed.body.data).toMatchObject({ label: 'T9', active: false });
  });

  it('rotating the QR changes the link and revokes devices already on that table', async () => {
    const tenant = await tenantWithRole('owner');
    const created = await tenant.agent.post('/api/a/tables').set(CSRF_HEADERS).send({ label: 'T1' });
    const tableId = created.body.data.id as string;
    const deviceSessionId = await createDeviceSession(tenant.brandId, tenant.branchId, tableId);

    const rotated = await tenant.agent
      .post(`/api/a/tables/${tableId}/rotate-qr`)
      .set(CSRF_HEADERS);
    expect(rotated.status).toBe(200);
    expect(rotated.body.data.qrUrl).not.toBe(created.body.data.qrUrl);

    const { rows } = await testPool.query<{ revoked_at: Date | null }>(
      'select revoked_at from device_sessions where id = $1',
      [deviceSessionId],
    );
    expect(rows[0]!.revoked_at).not.toBeNull();
  });

  it('serves the QR as a PNG', async () => {
    const tenant = await tenantWithRole('owner');
    const created = await tenant.agent.post('/api/a/tables').set(CSRF_HEADERS).send({ label: 'T1' });

    const image = await tenant.agent
      .get(`/api/a/tables/${created.body.data.id}/qr.png`)
      .buffer(true)
      .parse((res, callback) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => callback(null, Buffer.concat(chunks)));
      });

    expect(image.status).toBe(200);
    expect(image.headers['content-type']).toBe('image/png');
    const body = image.body as Buffer;
    expect(body.subarray(0, 8)).toEqual(
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    );
  });

  it('never exposes another brand’s tables', async () => {
    const first = await tenantWithRole('owner');
    const second = await tenantWithRole('owner');
    const created = await first.agent.post('/api/a/tables').set(CSRF_HEADERS).send({ label: 'T1' });
    const tableId = created.body.data.id as string;

    expect((await second.agent.get('/api/a/tables')).body.data).toEqual([]);
    expect(
      (await second.agent.patch(`/api/a/tables/${tableId}`).set(CSRF_HEADERS).send({ label: 'X' }))
        .status,
    ).toBe(404);
    expect((await second.agent.get(`/api/a/tables/${tableId}/qr.png`)).status).toBe(404);
    expect(
      (await second.agent.post(`/api/a/tables/${tableId}/rotate-qr`).set(CSRF_HEADERS)).status,
    ).toBe(404);
  });

  it('lists tables of the caller’s branch only', async () => {
    const tenant = await tenantWithRole('owner');
    await createTable(tenant.brandId, tenant.branchId, 'Seeded');

    const listed = await tenant.agent.get('/api/a/tables');
    expect(listed.body.data.map((table: { label: string }) => table.label)).toEqual(['Seeded']);
  });
});
