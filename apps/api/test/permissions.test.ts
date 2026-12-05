import cookieParser from 'cookie-parser';
import express from 'express';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { Action, StaffRole } from '@brewmez/shared';
import { ACTIONS, can } from '@brewmez/shared';
import { pool } from '../src/db/pool.js';
import { errorHandler } from '../src/middleware/error.js';
import { authenticate, requirePermission } from '../src/middleware/auth.js';
import { resetLoginRateLimiter } from '../src/modules/auth/login-limiter.js';
import { createTenant, loginAgent, sessionCookie } from './auth-fixtures.js';
import { resetDb } from './db.js';

afterAll(async () => {
  await pool.end();
});

beforeEach(async () => {
  await resetDb();
  resetLoginRateLimiter();
});

const probe = express();
probe.use(express.json());
probe.use(cookieParser());
probe.get(
  '/menu-edit',
  authenticate,
  requirePermission('menu.edit'),
  (_req, res) => void res.json({ data: { ok: true } }),
);
probe.get('/owner-only', authenticate, requirePermission('audit.view'), (_req, res) => {
  res.json({ data: { ok: true } });
});
probe.get('/check/:action', authenticate, (req, res, next) => {
  requirePermission(req.params.action as Action)(req, res, next);
}, (_req, res) => {
  res.json({ data: { ok: true } });
});
probe.use(errorHandler);

async function cookieFor(role: StaffRole): Promise<string> {
  const tenant = await createTenant(role);
  const login = await loginAgent(tenant.email, tenant.password);
  return sessionCookie(login.response);
}

describe('permission middleware', () => {
  it('returns 401 without a staff session', async () => {
    const response = await request(probe).get('/menu-edit');
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('unauthorized');
  });

  it('allows the roles named in the matrix', async () => {
    const owner = await cookieFor('owner');
    const manager = await cookieFor('manager');

    expect((await request(probe).get('/menu-edit').set('cookie', owner)).status).toBe(200);
    expect((await request(probe).get('/menu-edit').set('cookie', manager)).status).toBe(200);
  });

  it('returns 403 for a role without the action, default deny', async () => {
    const floor = await cookieFor('floor');
    const bar = await cookieFor('bar');

    const floorResponse = await request(probe).get('/menu-edit').set('cookie', floor);
    expect(floorResponse.status).toBe(403);
    expect(floorResponse.body.error.code).toBe('forbidden');

    expect((await request(probe).get('/menu-edit').set('cookie', bar)).status).toBe(403);
    expect((await request(probe).get('/owner-only').set('cookie', floor)).status).toBe(403);
  });

  it('matches the section 11.2 matrix for every staff role and action', async () => {
    const roles: StaffRole[] = ['owner', 'manager', 'floor', 'bar', 'kitchen'];
    const cookies = new Map<StaffRole, string>();
    for (const role of roles) cookies.set(role, await cookieFor(role));

    const staffActions = ACTIONS.filter(
      (action) => action !== 'order.place' && action !== 'order.view_own',
    );

    for (const action of staffActions) {
      for (const role of roles) {
        const response = await request(probe).get(`/check/${action}`).set('cookie', cookies.get(role)!);
        expect(response.status, `${role} / ${action}`).toBe(can(role, action) ? 200 : 403);
      }
    }
  });
});
