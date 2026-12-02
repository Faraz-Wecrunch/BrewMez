import { randomUUID } from 'node:crypto';
import type { StaffRole } from '@brewmez/shared';
import request from 'supertest';
import { app } from '../src/app.js';
import { hashPassword } from '../src/modules/auth/password.js';
import { testPool } from './db.js';
import { createBrand, createBranch } from './fixtures.js';

export const TEST_PASSWORD = 'correct-horse-battery';
export const CSRF_HEADERS = {
  'x-requested-by': 'web',
  origin: 'http://localhost:3000',
} as const;

export interface CreateAuthUserInput {
  brandId: string;
  branchIds?: string[];
  email?: string;
  name?: string;
  password?: string;
  role?: StaffRole;
  mustChangePassword?: boolean;
  active?: boolean;
}

export interface AuthUser {
  id: string;
  email: string;
  password: string;
}

export async function createAuthUser(input: CreateAuthUserInput): Promise<AuthUser> {
  const email = input.email ?? `staff-${randomUUID()}@example.com`;
  const password = input.password ?? TEST_PASSWORD;
  const passwordHash = await hashPassword(password);

  const { rows } = await testPool.query<{ id: string }>(
    `insert into users (brand_id, email, name, password_hash, role, must_change_password, active)
     values ($1, $2, $3, $4, $5, $6, $7) returning id`,
    [
      input.brandId,
      email,
      input.name ?? 'Test Staff',
      passwordHash,
      input.role ?? 'owner',
      input.mustChangePassword ?? false,
      input.active ?? true,
    ],
  );
  const id = rows[0]!.id;

  for (const branchId of input.branchIds ?? []) {
    await testPool.query('insert into user_branches (user_id, branch_id) values ($1, $2)', [
      id,
      branchId,
    ]);
  }

  return { id, email, password };
}

export type StaffAgent = ReturnType<typeof request.agent>;

export async function loginAgent(
  email: string,
  password = TEST_PASSWORD,
  agent: StaffAgent = request.agent(app),
): Promise<{ agent: StaffAgent; response: request.Response }> {
  const response = await agent
    .post('/api/s/auth/login')
    .set(CSRF_HEADERS)
    .send({ email, password });
  return { agent, response };
}

export function sessionCookie(response: request.Response): string {
  const header = response.headers['set-cookie'];
  const first = Array.isArray(header) ? header[0] : header;
  if (!first) throw new Error('login response had no Set-Cookie header');
  return first.split(';')[0]!;
}

/** Two-brand harness: every future tenant-scoped route extends it with a cross-tenant probe. */
export interface Tenant {
  brandId: string;
  branchId: string;
  userId: string;
  email: string;
  password: string;
  agent: StaffAgent;
}

export async function createTenant(role: StaffRole = 'owner', email?: string): Promise<Tenant> {
  const brandId = await createBrand();
  const branchId = await createBranch(brandId);
  const user = await createAuthUser({
    brandId,
    branchIds: [branchId],
    role,
    email,
  });

  const { agent, response } = await loginAgent(user.email, user.password);
  if (response.status !== 200) {
    throw new Error(`tenant login failed: ${response.status} ${JSON.stringify(response.body)}`);
  }

  return {
    brandId,
    branchId,
    userId: user.id,
    email: user.email,
    password: user.password,
    agent,
  };
}
