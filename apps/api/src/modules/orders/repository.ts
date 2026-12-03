import type { Order, Station } from '@brewmez/shared';
import type { PoolClient } from 'pg';
import { pool } from '../../db/pool.js';

export interface OrderRow {
  id: string;
  shortCode: string;
  status: Order['status'];
  paymentPref: Order['paymentPref'];
  subtotalMinor: string;
  discountMinor: string;
  taxMinor: string;
  totalMinor: string;
  note: string | null;
  createdAt: Date;
  expiresAt: Date;
  rejectReason: string | null;
}

const ORDER_FIELDS = `
  id, short_code as "shortCode", status, payment_pref as "paymentPref",
  subtotal_minor as "subtotalMinor", discount_minor as "discountMinor",
  tax_minor as "taxMinor", total_minor as "totalMinor", note,
  created_at as "createdAt", expires_at as "expiresAt", reject_reason as "rejectReason"`;

interface ItemRow {
  id: string;
  orderId: string;
  itemId: string;
  sizeId: string;
  itemName: string;
  sizeName: string;
  unitPriceMinor: string;
  quantity: number;
  lineTotalMinor: string;
  voided: boolean;
  note: string | null;
}

interface OptionRow {
  orderItemId: string;
  optionId: string;
  name: string;
  priceDeltaMinor: string;
}

interface TicketRow {
  id: string;
  orderId: string;
  station: Station;
  status: Order['tickets'][number]['status'];
}

async function hydrate(rows: OrderRow[]): Promise<Order[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((row) => row.id);
  const [items, options, tickets] = await Promise.all([
    pool.query<ItemRow>(
      `select id, order_id as "orderId", item_id as "itemId", size_id as "sizeId",
         item_name as "itemName", size_name as "sizeName",
         unit_price_minor as "unitPriceMinor", quantity, line_total_minor as "lineTotalMinor",
         (voided_at is not null) as voided, note
       from order_items where order_id = any($1) order by id`,
      [ids],
    ),
    pool.query<OptionRow>(
      `select o.order_item_id as "orderItemId", o.option_id as "optionId", o.option_name as name,
         o.price_delta_minor as "priceDeltaMinor"
       from order_item_options o
       join order_items i on i.id = o.order_item_id
       where i.order_id = any($1) order by o.id`,
      [ids],
    ),
    pool.query<TicketRow>(
      `select id, order_id as "orderId", station, status
       from order_tickets where order_id = any($1) order by station`,
      [ids],
    ),
  ]);

  const optionsByItem = new Map<string, OptionRow[]>();
  for (const option of options.rows) {
    const list = optionsByItem.get(option.orderItemId);
    if (list) list.push(option);
    else optionsByItem.set(option.orderItemId, [option]);
  }

  return rows.map((row) => ({
    id: row.id,
    shortCode: row.shortCode,
    status: row.status,
    paymentPref: row.paymentPref,
    subtotalMinor: Number(row.subtotalMinor),
    discountMinor: Number(row.discountMinor),
    taxMinor: Number(row.taxMinor),
    totalMinor: Number(row.totalMinor),
    note: row.note,
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
    rejectReason: row.rejectReason,
    items: items.rows
      .filter((item) => item.orderId === row.id)
      .map((item) => {
        const chosen = optionsByItem.get(item.id) ?? [];
        return {
          id: item.id,
          itemId: item.itemId,
          sizeId: item.sizeId,
          optionIds: chosen.map((option) => option.optionId),
          itemName: item.itemName,
          sizeName: item.sizeName,
          quantity: item.quantity,
          unitPriceMinor: Number(item.unitPriceMinor),
          lineTotalMinor: Number(item.lineTotalMinor),
          voided: item.voided,
          note: item.note,
          options: chosen.map((option) => ({
            name: option.name,
            priceDeltaMinor: Number(option.priceDeltaMinor),
          })),
        };
      }),
    tickets: tickets.rows
      .filter((ticket) => ticket.orderId === row.id)
      .map((ticket) => ({ id: ticket.id, station: ticket.station, status: ticket.status })),
  }));
}

export async function findOrderByIdForDevice(
  orderId: string,
  deviceSessionId: string,
): Promise<Order | null> {
  const { rows } = await pool.query<OrderRow>(
    `select ${ORDER_FIELDS} from orders where id = $1 and device_session_id = $2`,
    [orderId, deviceSessionId],
  );
  return (await hydrate(rows))[0] ?? null;
}

export async function findOrderByIdempotencyKey(
  deviceSessionId: string,
  idempotencyKey: string,
): Promise<Order | null> {
  const { rows } = await pool.query<OrderRow>(
    `select ${ORDER_FIELDS} from orders
     where device_session_id = $1 and idempotency_key = $2`,
    [deviceSessionId, idempotencyKey],
  );
  return (await hydrate(rows))[0] ?? null;
}

/** Section 8.1: this device's orders from the last 24 hours, newest first. */
export async function listOrdersForDevice(deviceSessionId: string): Promise<Order[]> {
  const { rows } = await pool.query<OrderRow>(
    `select ${ORDER_FIELDS} from orders
     where device_session_id = $1 and created_at >= now() - interval '24 hours'
     order by created_at desc`,
    [deviceSessionId],
  );
  return hydrate(rows);
}

export async function hasPendingOrder(deviceSessionId: string): Promise<boolean> {
  const { rowCount } = await pool.query(
    "select 1 from orders where device_session_id = $1 and status = 'pending'",
    [deviceSessionId],
  );
  return (rowCount ?? 0) > 0;
}

export interface OrderableItemRow {
  id: string;
  name: string;
  station: Station;
}

export interface OrderableSizeRow {
  id: string;
  itemId: string;
  name: string;
  priceMinor: string;
}

export interface AttachedGroupRow {
  itemId: string;
  groupId: string;
  minSelect: number;
  maxSelect: number;
}

export interface AttachedOptionRow {
  itemId: string;
  groupId: string;
  optionId: string;
  name: string;
  priceDeltaMinor: string;
}

export async function loadOrderableItems(
  brandId: string,
  itemIds: string[],
): Promise<OrderableItemRow[]> {
  const { rows } = await pool.query<OrderableItemRow>(
    `select i.id, i.name, c.station
     from items i
     join categories c on c.id = i.category_id and c.brand_id = $1 and c.active
     where i.brand_id = $1 and i.active and i.id = any($2)`,
    [brandId, itemIds],
  );
  return rows;
}

export async function loadOrderableSizes(
  brandId: string,
  sizeIds: string[],
): Promise<OrderableSizeRow[]> {
  const { rows } = await pool.query<OrderableSizeRow>(
    `select id, item_id as "itemId", name, price_minor as "priceMinor"
     from item_sizes where brand_id = $1 and active and id = any($2)`,
    [brandId, sizeIds],
  );
  return rows;
}

export async function loadAttachedGroups(
  brandId: string,
  itemIds: string[],
): Promise<AttachedGroupRow[]> {
  const { rows } = await pool.query<AttachedGroupRow>(
    `select iog.item_id as "itemId", g.id as "groupId", g.min_select as "minSelect",
       g.max_select as "maxSelect"
     from item_option_groups iog
     join items i on i.id = iog.item_id and i.brand_id = $1
     join option_groups g on g.id = iog.group_id and g.brand_id = $1 and g.active
     where iog.item_id = any($2)`,
    [brandId, itemIds],
  );
  return rows;
}

export async function loadAttachedOptions(
  brandId: string,
  itemIds: string[],
): Promise<AttachedOptionRow[]> {
  const { rows } = await pool.query<AttachedOptionRow>(
    `select iog.item_id as "itemId", g.id as "groupId", o.id as "optionId", o.name,
       o.price_delta_minor as "priceDeltaMinor"
     from item_option_groups iog
     join items i on i.id = iog.item_id and i.brand_id = $1
     join option_groups g on g.id = iog.group_id and g.brand_id = $1 and g.active
     join options o on o.group_id = g.id and o.brand_id = $1 and o.active
     where iog.item_id = any($2)`,
    [brandId, itemIds],
  );
  return rows;
}

export async function unavailableItemIds(
  branchId: string,
  itemIds: string[],
): Promise<string[]> {
  const { rows } = await pool.query<{ id: string }>(
    `select item_id as id from branch_item_availability
     where branch_id = $1 and available = false and item_id = any($2)`,
    [branchId, itemIds],
  );
  return rows.map((row) => row.id);
}

export async function unavailableOptionIds(
  branchId: string,
  optionIds: string[],
): Promise<string[]> {
  if (optionIds.length === 0) return [];
  const { rows } = await pool.query<{ id: string }>(
    `select option_id as id from branch_option_availability
     where branch_id = $1 and available = false and option_id = any($2)`,
    [branchId, optionIds],
  );
  return rows.map((row) => row.id);
}

export interface NewOrderLine {
  itemId: string;
  sizeId: string;
  itemName: string;
  sizeName: string;
  unitPriceMinor: number;
  quantity: number;
  lineTotalMinor: number;
  station: Station;
  note: string | null;
  options: { optionId: string; name: string; priceDeltaMinor: number }[];
}

export interface NewOrder {
  brandId: string;
  branchId: string;
  tableId: string;
  deviceSessionId: string;
  idempotencyKey: string;
  paymentPref: Order['paymentPref'];
  note: string | null;
  subtotalMinor: number;
  totalMinor: number;
  currency: string;
  pendingOrderTtlMin: number;
  businessDayCutoffHour: number;
  timezone: string;
  lines: NewOrderLine[];
}

export async function insertOrder(
  client: PoolClient,
  input: NewOrder,
): Promise<{ orderId: string; shortCode: string; businessDate: string }> {
  const date = await client.query<{ businessDate: string }>(
    `select (((now() at time zone $1) - make_interval(hours => $2))::date)::text as "businessDate"`,
    [input.timezone, input.businessDayCutoffHour],
  );
  const businessDate = date.rows[0]!.businessDate;

  const counter = await client.query<{ lastNumber: number }>(
    `insert into branch_order_counters (branch_id, business_date, last_number)
     values ($1, $2, 1)
     on conflict (branch_id, business_date)
     do update set last_number = branch_order_counters.last_number + 1
     returning last_number as "lastNumber"`,
    [input.branchId, businessDate],
  );
  const shortCode = `#${counter.rows[0]!.lastNumber}`;

  const order = await client.query<{ orderId: string }>(
    `insert into orders
       (brand_id, branch_id, table_id, device_session_id, status, payment_pref, note,
        subtotal_minor, discount_minor, tax_minor, total_minor, currency, idempotency_key,
        expires_at, short_code, business_date, source)
     values ($1, $2, $3, $4, 'pending', $5, $6, $7, 0, 0, $8, $9, $10,
        now() + make_interval(mins => $11), $12, $13, 'customer')
     returning id as "orderId"`,
    [
      input.brandId,
      input.branchId,
      input.tableId,
      input.deviceSessionId,
      input.paymentPref,
      input.note,
      input.subtotalMinor,
      input.totalMinor,
      input.currency,
      input.idempotencyKey,
      input.pendingOrderTtlMin,
      shortCode,
      businessDate,
    ],
  );
  const orderId = order.rows[0]!.orderId;

  for (const line of input.lines) {
    const inserted = await client.query<{ id: string }>(
      `insert into order_items
         (brand_id, order_id, item_id, size_id, item_name, size_name, unit_price_minor,
          quantity, line_total_minor, station, note)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       returning id`,
      [
        input.brandId,
        orderId,
        line.itemId,
        line.sizeId,
        line.itemName,
        line.sizeName,
        line.unitPriceMinor,
        line.quantity,
        line.lineTotalMinor,
        line.station,
        line.note,
      ],
    );
    for (const option of line.options) {
      await client.query(
        `insert into order_item_options
           (order_item_id, option_id, option_name, price_delta_minor)
         values ($1, $2, $3, $4)`,
        [inserted.rows[0]!.id, option.optionId, option.name, option.priceDeltaMinor],
      );
    }
  }

  return { orderId, shortCode, businessDate };
}

/** Section 7.3: the expiry job moves pending orders past expires_at to expired. */
export async function expirePendingOrders(): Promise<
  { id: string; brandId: string; branchId: string }[]
> {
  const { rows } = await pool.query<{ id: string; brandId: string; branchId: string }>(
    `update orders set status = 'expired'
     where status = 'pending' and expires_at <= now()
     returning id, brand_id as "brandId", branch_id as "branchId"`,
  );
  return rows;
}

export async function cancelPendingOrder(
  orderId: string,
  deviceSessionId: string,
): Promise<boolean> {
  const { rowCount } = await pool.query(
    `update orders set status = 'cancelled'
     where id = $1 and device_session_id = $2 and status = 'pending'`,
    [orderId, deviceSessionId],
  );
  return (rowCount ?? 0) > 0;
}
