import type { QueryResultRow } from 'pg';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { pool } from '../src/db/pool.js';
import { resetLoginRateLimiter } from '../src/modules/auth/login-limiter.js';
import { seedPulse } from '../scripts/seed-pulse.js';
import { loginAgent } from './auth-fixtures.js';
import { resetDb, testPool } from './db.js';

afterAll(async () => {
  await pool.end();
});

beforeEach(async () => {
  await resetDb();
  resetLoginRateLimiter();
});

const OWNER = {
  ownerEmail: 'pulse-owner@pulse.test',
  ownerPassword: 'pulse-seed-password',
};

async function count(table: string): Promise<number> {
  const { rows } = await testPool.query<{ count: number }>(`select count(*)::int as count from ${table}`);
  return rows[0]!.count;
}

async function scalar<T extends QueryResultRow>(sql: string, params: unknown[] = []): Promise<T> {
  const { rows } = await testPool.query<T>(sql, params);
  return rows[0]!;
}

async function priceOf(itemName: string): Promise<number> {
  const row = await scalar<{ price_minor: string }>(
    `select s.price_minor from items i join item_sizes s on s.item_id = i.id
     where i.name = $1 and s.is_default`,
    [itemName],
  );
  return Number(row.price_minor);
}

async function groupsOf(itemName: string): Promise<string[]> {
  const { rows } = await testPool.query<{ name: string }>(
    `select g.name from item_option_groups iog
     join option_groups g on g.id = iog.group_id
     join items i on i.id = iog.item_id
     where i.name = $1 order by g.sort_order`,
    [itemName],
  );
  return rows.map((row) => row.name);
}

describe('seed-pulse', () => {
  it('imports 76 Pulse items with correct minor-unit prices and no duplicates on a second run', async () => {
    const first = await seedPulse(OWNER);
    expect(first).toMatchObject({ categories: 9, items: 76, createdOwner: true });
    expect(first.createdStaff.map((staff) => staff.role).sort()).toEqual([
      'bar',
      'floor',
      'kitchen',
      'manager',
    ]);

    const second = await seedPulse(OWNER);
    expect(second).toMatchObject({ categories: 9, items: 76, createdOwner: false });
    expect(second.createdStaff).toEqual([]);

    expect(await count('brands')).toBe(1);
    expect(await count('branches')).toBe(1);
    expect(await count('dining_tables')).toBe(10);
    expect(await count('branch_settings')).toBe(1);
    expect(await count('branch_tax_rules')).toBe(4);
    expect(await count('users')).toBe(5);
    expect(await count('user_branches')).toBe(5);
    expect(await count('categories')).toBe(9);
    expect(await count('items')).toBe(76);
    expect(await count('item_sizes')).toBe(76);
    expect(await count('option_groups')).toBe(4);
    expect(await count('options')).toBe(16);
    expect(await count('item_option_groups')).toBe(66);

    expect(await count("item_sizes where name = 'Regular'")).toBe(38);
    expect(await count("item_sizes where name = 'Standard'")).toBe(38);
    expect(await count('item_sizes where is_default')).toBe(76);

    // Spot prices from docs/pulse-seed-data.md, in minor units.
    expect(await priceOf('Espresso Doppio')).toBe(52000);
    expect(await priceOf('Piccolo')).toBe(67000);
    expect(await priceOf('Pistachio Latte')).toBe(136000);
    expect(await priceOf('Mango Matcha')).toBe(119900);
    expect(await priceOf('V60 Hot')).toBe(85000);
    expect(await priceOf('Still Water')).toBe(18000);
    expect(await priceOf('Chicken Caesar')).toBe(125000);
    expect(await priceOf('Beef Cubano')).toBe(200000);
    expect(await priceOf('French Toast (Lotus)')).toBe(225000);
    expect(await priceOf('Wedges')).toBe(25000);

    expect(await count("items where name = 'Picollo'")).toBe(0);
    expect(await count("items where name = 'Sandwitch'")).toBe(0);
    expect(await count("items where name = 'Flavoured Latte'")).toBe(1);

    const flavoured = await scalar<{ category: string; station: string }>(
      `select c.name as category, c.station from items i join categories c on c.id = i.category_id
       where i.name = 'Flavoured Latte'`,
    );
    expect(flavoured).toEqual({ category: 'Hot Drinks', station: 'bar' });

    const wedges = await scalar<{ category: string; station: string }>(
      `select c.name as category, c.station from items i join categories c on c.id = i.category_id
       where i.name = 'Wedges'`,
    );
    expect(wedges).toEqual({ category: 'Burgers and Magnetics', station: 'kitchen' });

    expect(await groupsOf('Cafe Latte')).toEqual(['Milk', 'Drink add-ons']);
    expect(await groupsOf('Espresso Doppio')).toEqual(['Drink add-ons']);
    expect(await groupsOf('V60 Hot')).toEqual([]);
    expect(await groupsOf('Still Water')).toEqual([]);
    expect(await groupsOf('Wedges')).toEqual([]);
    expect(await groupsOf('Flavoured Latte')).toEqual(['Milk', 'Drink add-ons', 'Flavour']);
    expect(await groupsOf('Chicken Caesar')).toEqual(['Bread']);

    const attachments = await testPool.query<{ name: string; count: number }>(
      `select g.name, count(*)::int as count from item_option_groups iog
       join option_groups g on g.id = iog.group_id group by g.name order by g.name`,
    );
    expect(
      Object.fromEntries(attachments.rows.map((row) => [row.name, row.count])),
    ).toEqual({ Bread: 1, 'Drink add-ons': 34, Flavour: 1, Milk: 30 });

    expect(
      Number(
        (
          await scalar<{ price_delta_minor: string }>(
            "select price_delta_minor from options where name = 'Oat Milk'",
          )
        ).price_delta_minor,
      ),
    ).toBe(50000);
    expect(
      Number(
        (
          await scalar<{ price_delta_minor: string }>(
            "select price_delta_minor from options where name = 'Cheese Foam'",
          )
        ).price_delta_minor,
      ),
    ).toBe(20000);

    const tables = await testPool.query<{ label: string; qr_token: string }>(
      'select label, qr_token from dining_tables order by label',
    );
    expect(
      tables.rows
        .map((row) => row.label)
        .sort((a, b) => Number(a.slice(1)) - Number(b.slice(1))),
    ).toEqual(['T1', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'T8', 'T9', 'T10']);
    expect(new Set(tables.rows.map((row) => row.qr_token)).size).toBe(10);

    const taxes = await testPool.query<{ payment_method: string; rate_bps: number }>(
      'select payment_method, rate_bps from branch_tax_rules order by payment_method',
    );
    expect(
      Object.fromEntries(taxes.rows.map((row) => [row.payment_method, row.rate_bps])),
    ).toEqual({ card: 800, cash: 1600, other: 1600, wallet: 800 });

    const settings = await scalar<{ max_order_total_minor: string; pending_order_ttl_min: number }>(
      'select max_order_total_minor, pending_order_ttl_min from branch_settings',
    );
    expect(settings).toEqual({ max_order_total_minor: '1000000', pending_order_ttl_min: 10 });

    const owner = await scalar<{
      email: string;
      role: string;
      must_change_password: boolean;
    }>("select email, role, must_change_password from users where role = 'owner'");
    expect(owner).toEqual({
      email: OWNER.ownerEmail,
      role: 'owner',
      must_change_password: true,
    });

    const staff = await testPool.query<{ role: string; must_change_password: boolean }>(
      "select role, must_change_password from users where role <> 'owner' order by role",
    );
    expect(staff.rows).toEqual([
      { role: 'bar', must_change_password: true },
      { role: 'floor', must_change_password: true },
      { role: 'kitchen', must_change_password: true },
      { role: 'manager', must_change_password: true },
    ]);

    const floor = first.createdStaff.find((member) => member.role === 'floor')!;
    const floorLogin = await loginAgent(floor.email, floor.temporaryPassword);
    expect(floorLogin.response.status).toBe(200);

    // The second run must not reset a password the owner already changed.
    const login = await loginAgent(OWNER.ownerEmail, OWNER.ownerPassword);
    expect(login.response.status).toBe(200);
  });
});
