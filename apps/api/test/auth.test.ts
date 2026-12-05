import cookieParser from 'cookie-parser';
import express from 'express';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { app } from '../src/app.js';
import { config } from '../src/config.js';
import { pool } from '../src/db/pool.js';
import { errorHandler } from '../src/middleware/error.js';
import { rejectPasswordChangePending, authenticate } from '../src/middleware/auth.js';
import { resetLoginRateLimiter } from '../src/modules/auth/login-limiter.js';
import { sessionCookieOptions } from '../src/modules/auth/session.js';
import { deviceCookieOptions } from '../src/modules/customer/session.js';
import {
  CSRF_HEADERS,
  createAuthUser,
  createTenant,
  loginAgent,
  sessionCookie,
  TEST_PASSWORD,
} from './auth-fixtures.js';
import { resetDb, testPool } from './db.js';
import { createBrand, createBranch } from './fixtures.js';

afterAll(async () => {
  await pool.end();
});

beforeEach(async () => {
  await resetDb();
  resetLoginRateLimiter();
});

async function tenantWithBranch() {
  const brandId = await createBrand();
  const branchId = await createBranch(brandId);
  return { brandId, branchId };
}

describe('staff login', () => {
  it('signs in and sets the ss cookie', async () => {
    const { brandId, branchId } = await tenantWithBranch();
    const user = await createAuthUser({ brandId, branchIds: [branchId], role: 'owner' });

    const response = await request(app)
      .post('/api/s/auth/login')
      .set(CSRF_HEADERS)
      .send({ email: user.email, password: user.password });

    expect(response.status).toBe(200);
    expect(response.body.data.user).toMatchObject({ id: user.id, email: user.email, role: 'owner' });
    expect(response.body.data.brand.id).toBe(brandId);
    expect(response.body.data.branches).toEqual([{ id: branchId, name: 'Test Branch' }]);
    expect(response.body.data.user.mustChangePassword).toBe(false);
    expect(JSON.stringify(response.body)).not.toContain(user.password);

    const cookie = response.headers['set-cookie']?.[0] ?? '';
    expect(cookie).toContain('ss=');
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Lax');
    expect(cookie).toContain('Path=/');
  });

  it('marks both cookies Secure when the public site is https (11.11)', () => {
    const mutable = config as { publicBaseUrl: string };
    const original = mutable.publicBaseUrl;
    try {
      mutable.publicBaseUrl = 'https://pulse.example';
      expect(sessionCookieOptions()).toMatchObject({ httpOnly: true, secure: true, sameSite: 'lax' });
      expect(deviceCookieOptions()).toMatchObject({ httpOnly: true, secure: true, sameSite: 'lax' });
    } finally {
      mutable.publicBaseUrl = original;
    }
  });

  it('accepts a matching Referer when Origin is absent', async () => {
    const { brandId } = await tenantWithBranch();
    const user = await createAuthUser({ brandId });

    const response = await request(app)
      .post('/api/s/auth/login')
      .set('x-requested-by', 'web')
      .set('referer', 'http://localhost:3000/staff/login')
      .send({ email: user.email, password: user.password });

    expect(response.status).toBe(200);
  });

  it('rejects a wrong password with the same generic error as an unknown email', async () => {
    const { brandId } = await tenantWithBranch();
    const user = await createAuthUser({ brandId });

    const wrong = await request(app)
      .post('/api/s/auth/login')
      .set(CSRF_HEADERS)
      .send({ email: user.email, password: 'wrong-password' });
    const unknown = await request(app)
      .post('/api/s/auth/login')
      .set(CSRF_HEADERS)
      .send({ email: 'nobody@example.com', password: 'wrong-password' });

    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(wrong.body.error).toEqual(unknown.body.error);
    expect(wrong.body.error.message).toBe('Invalid email or password');

    const { rows } = await testPool.query<{ failed_logins: number }>(
      'select failed_logins from users where id = $1',
      [user.id],
    );
    expect(rows[0]!.failed_logins).toBe(1);
  });

  it('locks the account for 15 minutes after five failed attempts', async () => {
    const { brandId } = await tenantWithBranch();
    const user = await createAuthUser({ brandId });

    for (let attempt = 0; attempt < 5; attempt += 1) {
      const response = await request(app)
        .post('/api/s/auth/login')
        .set(CSRF_HEADERS)
        .send({ email: user.email, password: 'wrong-password' });
      expect(response.status).toBe(401);
    }

    const { rows } = await testPool.query<{ locked_until: Date | null }>(
      'select locked_until from users where id = $1',
      [user.id],
    );
    expect(rows[0]!.locked_until).not.toBeNull();

    const locked = await loginAgent(user.email, user.password);
    expect(locked.response.status).toBe(401);

    await testPool.query("update users set locked_until = now() - interval '1 second' where id = $1", [
      user.id,
    ]);
    const afterLock = await loginAgent(user.email, user.password);
    expect(afterLock.response.status).toBe(200);
  });

  it('rejects an inactive user', async () => {
    const { brandId } = await tenantWithBranch();
    const user = await createAuthUser({ brandId, active: false });

    const response = await request(app)
      .post('/api/s/auth/login')
      .set(CSRF_HEADERS)
      .send({ email: user.email, password: user.password });

    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('unauthorized');
  });

  it('rejects unknown body fields', async () => {
    const response = await request(app)
      .post('/api/s/auth/login')
      .set(CSRF_HEADERS)
      .send({ email: 'a@b.co', password: 'x', role: 'owner' });

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('validation_failed');
  });

  it('limits login attempts per IP', async () => {
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const response = await request(app)
        .post('/api/s/auth/login')
        .set(CSRF_HEADERS)
        .send({ email: 'nobody@example.com', password: 'wrong-password' });
      expect(response.status).toBe(401);
    }

    const limited = await request(app)
      .post('/api/s/auth/login')
      .set(CSRF_HEADERS)
      .send({ email: 'nobody@example.com', password: 'wrong-password' });

    expect(limited.status).toBe(429);
    expect(limited.body.error.code).toBe('rate_limited');
    expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
  });
});

describe('staff session', () => {
  it('returns 401 without a session cookie', async () => {
    const response = await request(app).get('/api/s/auth/me');
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('unauthorized');
  });

  it('returns 401 for an unknown or malformed cookie', async () => {
    const response = await request(app).get('/api/s/auth/me').set('cookie', 'ss=not-a-real-token');
    expect(response.status).toBe(401);
  });

  it('returns the session for the cookie', async () => {
    const tenant = await createTenant();
    const response = await tenant.agent.get('/api/s/auth/me');

    expect(response.status).toBe(200);
    expect(response.body.data.user.id).toBe(tenant.userId);
    expect(response.body.data.brand.id).toBe(tenant.brandId);
    expect(response.body.data.branches.map((branch: { id: string }) => branch.id)).toEqual([
      tenant.branchId,
    ]);
  });

  it('rejects an expired session', async () => {
    const tenant = await createTenant();
    await testPool.query(
      "update staff_sessions set expires_at = now() - interval '1 second' where user_id = $1",
      [tenant.userId],
    );

    const response = await tenant.agent.get('/api/s/auth/me');
    expect(response.status).toBe(401);
  });

  it('logout revokes the session and clears the cookie', async () => {
    const tenant = await createTenant();

    const logout = await tenant.agent.post('/api/s/auth/logout').set(CSRF_HEADERS).send({});
    expect(logout.status).toBe(200);
    expect(logout.body).toEqual({ data: { ok: true } });

    const memory = await tenant.agent.get('/api/s/auth/me');
    expect(memory.status).toBe(401);
  });
});

describe('change password', () => {
  it('rejects a wrong current password and a short new password', async () => {
    const tenant = await createTenant();

    const wrong = await tenant.agent
      .post('/api/s/auth/change-password')
      .set(CSRF_HEADERS)
      .send({ currentPassword: 'nope', newPassword: 'another-good-password' });
    expect(wrong.status).toBe(401);

    const short = await tenant.agent
      .post('/api/s/auth/change-password')
      .set(CSRF_HEADERS)
      .send({ currentPassword: tenant.password, newPassword: 'short' });
    expect(short.status).toBe(400);
    expect(short.body.error.code).toBe('validation_failed');
    expect(short.body.error.fields.newPassword).toBeDefined();
  });

  it('changes the password, revokes other sessions and keeps the current one', async () => {
    const tenant = await createTenant();
    const second = await loginAgent(tenant.email, tenant.password);
    const newPassword = 'a-brand-new-secret';

    const changed = await tenant.agent
      .post('/api/s/auth/change-password')
      .set(CSRF_HEADERS)
      .send({ currentPassword: tenant.password, newPassword });
    expect(changed.status).toBe(200);

    const current = await tenant.agent.get('/api/s/auth/me');
    expect(current.status).toBe(200);

    const revoked = await second.agent.get('/api/s/auth/me');
    expect(revoked.status).toBe(401);

    const oldLogin = await loginAgent(tenant.email, tenant.password);
    expect(oldLogin.response.status).toBe(401);

    const newLogin = await loginAgent(tenant.email, newPassword);
    expect(newLogin.response.status).toBe(200);
  });

  it('clears the forced-change flag and blocks other routes until then', async () => {
    const { brandId, branchId } = await tenantWithBranch();
    const user = await createAuthUser({
      brandId,
      branchIds: [branchId],
      mustChangePassword: true,
    });

    const probe = express();
    probe.use(express.json());
    probe.use(cookieParser());
    probe.post(
      '/probe',
      authenticate,
      rejectPasswordChangePending,
      (_req, res) => void res.json({ data: { ok: true } }),
    );
    probe.use(errorHandler);

    const { agent, response } = await loginAgent(user.email, user.password);
    expect(response.status).toBe(200);
    expect(response.body.data.user.mustChangePassword).toBe(true);

    const cookie = sessionCookie(response);
    const blocked = await request(probe).post('/probe').set('cookie', cookie);
    expect(blocked.status).toBe(403);
    expect(blocked.body.error.code).toBe('password_change_required');

    const changed = await agent
      .post('/api/s/auth/change-password')
      .set(CSRF_HEADERS)
      .send({ currentPassword: user.password, newPassword: TEST_PASSWORD + '-new' });
    expect(changed.status).toBe(200);

    const allowed = await request(probe).post('/probe').set('cookie', cookie);
    expect(allowed.status).toBe(200);

    const me = await agent.get('/api/s/auth/me');
    expect(me.body.data.user.mustChangePassword).toBe(false);
  });
});

describe('request hardening', () => {
  it('rejects a write without X-Requested-By', async () => {
    const response = await request(app)
      .post('/api/s/auth/login')
      .set('origin', 'http://localhost:3000')
      .send({ email: 'a@b.co', password: 'x' });

    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe('forbidden');
  });

  it('rejects a foreign origin', async () => {
    const response = await request(app)
      .post('/api/s/auth/login')
      .set('x-requested-by', 'web')
      .set('origin', 'https://evil.example.com')
      .send({ email: 'a@b.co', password: 'x' });

    expect(response.status).toBe(403);
  });

  it('rejects a non-JSON write body', async () => {
    const response = await request(app)
      .post('/api/s/auth/login')
      .set(CSRF_HEADERS)
      .type('text/plain')
      .send('email=a@b.co');

    expect(response.status).toBe(403);
  });

  it('rejects a body over 100 KB', async () => {
    const response = await request(app)
      .post('/api/s/auth/login')
      .set(CSRF_HEADERS)
      .send({ email: 'a@b.co', password: 'x'.repeat(120 * 1024) });

    expect(response.status).toBe(413);
    expect(response.body.error.code).toBe('validation_failed');
  });

  it('sets the security headers', async () => {
    const response = await request(app).get('/healthz');
    expect(response.headers['content-security-policy']).toContain("default-src 'self'");
    expect(response.headers['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(response.headers['referrer-policy']).toBe('no-referrer');
    expect(response.headers['strict-transport-security']).toContain('max-age=');
  });
});
