import { randomUUID } from 'node:crypto';
import { testPool } from './db.js';

export async function createBrand(): Promise<string> {
  const { rows } = await testPool.query<{ id: string }>(
    'insert into brands (name, slug) values ($1, $2) returning id',
    ['Test Brand', `brand-${randomUUID()}`],
  );
  return rows[0]!.id;
}

export async function createBranch(brandId: string): Promise<string> {
  const { rows } = await testPool.query<{ id: string }>(
    'insert into branches (brand_id, name, slug) values ($1, $2, $3) returning id',
    [brandId, 'Test Branch', `branch-${randomUUID()}`],
  );
  return rows[0]!.id;
}

export async function createTable(
  brandId: string,
  branchId: string,
  label = 'T1',
): Promise<string> {
  const { rows } = await testPool.query<{ id: string }>(
    'insert into dining_tables (brand_id, branch_id, label, qr_token) values ($1, $2, $3, $4) returning id',
    [brandId, branchId, label, `qr-${randomUUID()}`],
  );
  return rows[0]!.id;
}

export async function createDeviceSession(
  brandId: string,
  branchId: string,
  tableId: string,
): Promise<string> {
  const { rows } = await testPool.query<{ id: string }>(
    `insert into device_sessions
       (brand_id, branch_id, table_id, token_hash, client_device_id, label, idle_expires_at, hard_expires_at)
     values ($1, $2, $3, $4, $5, 'test device', now() + interval '60 minutes', now() + interval '240 minutes')
     returning id`,
    [brandId, branchId, tableId, `token-${randomUUID()}`, randomUUID()],
  );
  return rows[0]!.id;
}

export async function createUser(
  brandId: string,
  email = `${randomUUID()}@example.com`,
  role = 'owner',
): Promise<string> {
  const { rows } = await testPool.query<{ id: string }>(
    'insert into users (brand_id, email, name, password_hash, role) values ($1, $2, $3, $4, $5) returning id',
    [brandId, email, 'Test User', 'hash', role],
  );
  return rows[0]!.id;
}

export async function createItem(
  brandId: string,
): Promise<{ categoryId: string; itemId: string; sizeId: string }> {
  const category = await testPool.query<{ id: string }>(
    "insert into categories (brand_id, name, station) values ($1, 'Coffee', 'bar') returning id",
    [brandId],
  );
  const categoryId = category.rows[0]!.id;
  const item = await testPool.query<{ id: string }>(
    'insert into items (brand_id, category_id, name) values ($1, $2, $3) returning id',
    [brandId, categoryId, 'Latte'],
  );
  const itemId = item.rows[0]!.id;
  const size = await testPool.query<{ id: string }>(
    "insert into item_sizes (brand_id, item_id, name, price_minor, is_default) values ($1, $2, 'Regular', 52000, true) returning id",
    [brandId, itemId],
  );
  return { categoryId, itemId, sizeId: size.rows[0]!.id };
}

export interface OrderInput {
  brandId: string;
  branchId: string;
  tableId: string;
  deviceSessionId: string;
  status?: string;
  idempotencyKey?: string;
}

export async function createOrder(input: OrderInput): Promise<string> {
  const { rows } = await testPool.query<{ id: string }>(
    `insert into orders
       (brand_id, branch_id, table_id, device_session_id, status, payment_pref,
        subtotal_minor, total_minor, currency, idempotency_key, expires_at, short_code, business_date)
     values ($1, $2, $3, $4, $5, 'table', 52000, 52000, 'PKR', $6, now() + interval '10 minutes', $7, current_date)
     returning id`,
    [
      input.brandId,
      input.branchId,
      input.tableId,
      input.deviceSessionId,
      input.status ?? 'pending',
      input.idempotencyKey ?? randomUUID(),
      `#${randomUUID()}`,
    ],
  );
  return rows[0]!.id;
}

export async function createTableSession(
  brandId: string,
  branchId: string,
  tableId: string,
  status = 'open',
): Promise<string> {
  const { rows } = await testPool.query<{ id: string }>(
    'insert into table_sessions (brand_id, branch_id, table_id, status) values ($1, $2, $3, $4) returning id',
    [brandId, branchId, tableId, status],
  );
  return rows[0]!.id;
}

export async function createOptionGroup(brandId: string, minSelect = 0, maxSelect = 1): Promise<string> {
  const { rows } = await testPool.query<{ id: string }>(
    'insert into option_groups (brand_id, name, min_select, max_select) values ($1, $2, $3, $4) returning id',
    [brandId, 'Milk', minSelect, maxSelect],
  );
  return rows[0]!.id;
}
