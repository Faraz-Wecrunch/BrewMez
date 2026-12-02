import type { StaffRole, StaffUser } from '@brewmez/shared';
import type { PoolClient } from 'pg';
import { pool } from '../../db/pool.js';

export interface StaffRow {
  id: string;
  email: string;
  name: string;
  role: StaffRole;
  active: boolean;
  lastLoginAt: Date | null;
  mustChangePassword: boolean;
}

const USER_FIELDS = `id, email, name, role, active,
  last_login_at as "lastLoginAt", must_change_password as "mustChangePassword"`;

export function toStaffUser(row: StaffRow): StaffUser {
  return {
    ...row,
    lastLoginAt: row.lastLoginAt ? row.lastLoginAt.toISOString() : null,
  };
}

export async function listStaff(brandId: string): Promise<StaffUser[]> {
  const { rows } = await pool.query<StaffRow>(
    `select ${USER_FIELDS} from users where brand_id = $1 order by name, email`,
    [brandId],
  );
  return rows.map(toStaffUser);
}

export async function findStaff(brandId: string, id: string): Promise<StaffUser | null> {
  const { rows } = await pool.query<StaffRow>(
    `select ${USER_FIELDS} from users where brand_id = $1 and id = $2`,
    [brandId, id],
  );
  return rows[0] ? toStaffUser(rows[0]) : null;
}

/** users_email_uq is on lower(email) across the whole installation, not per brand. */
export async function emailTaken(email: string): Promise<boolean> {
  const { rowCount } = await pool.query('select 1 from users where lower(email) = lower($1)', [
    email,
  ]);
  return (rowCount ?? 0) > 0;
}

export async function saveStaff(
  client: PoolClient,
  brandId: string,
  id: string,
  patch: { role?: StaffRole; active?: boolean },
): Promise<void> {
  await client.query(
    `update users set role = coalesce($3, role), active = coalesce($4, active), updated_at = now()
     where brand_id = $1 and id = $2`,
    [brandId, id, patch.role ?? null, patch.active ?? null],
  );
}
