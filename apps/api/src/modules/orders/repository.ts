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

export async function hydrate(rows: OrderRow[]): Promise<Order[]> {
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
  deviceSessionId: string | null;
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
  /** Staff-entered orders (16.5) are accepted immediately and have no device session. */
  source?: 'customer' | 'staff';
  status?: 'pending' | 'accepted';
  createdBy?: string | null;
  acceptedBy?: string | null;
  tableSessionId?: string | null;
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
        expires_at, short_code, business_date, source, created_by, table_session_id,
        accepted_at, accepted_by)
     values ($1, $2, $3, $4, $5, $6, $7, $8, 0, 0, $9, $10, $11,
        now() + make_interval(mins => $12), $13, $14, $15, $16, $17,
        $18::timestamptz, $19)
     returning id as "orderId"`,
    [
      input.brandId,
      input.branchId,
      input.tableId,
      input.deviceSessionId,
      input.status ?? 'pending',
      input.paymentPref,
      input.note,
      input.subtotalMinor,
      input.totalMinor,
      input.currency,
      input.idempotencyKey,
      input.pendingOrderTtlMin,
      shortCode,
      businessDate,
      input.source ?? 'customer',
      input.createdBy ?? null,
      input.tableSessionId ?? null,
      input.status === 'accepted' ? new Date() : null,
      input.acceptedBy ?? null,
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
  { id: string; brandId: string; branchId: string; deviceSessionId: string | null }[]
> {
  const { rows } = await pool.query<{
    id: string;
    brandId: string;
    branchId: string;
    deviceSessionId: string | null;
  }>(
    `update orders set status = 'expired'
     where status = 'pending' and expires_at <= now()
     returning id, brand_id as "brandId", branch_id as "branchId",
       device_session_id as "deviceSessionId"`,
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

// ---------------------------------------------------------------------------
// Staff approval, floor data and staff-entered orders (7.3, 7.4, 8.2, 16.5)
// ---------------------------------------------------------------------------

const STAFF_ORDER_FIELDS = `
  o.id, o.short_code as "shortCode", o.status, o.payment_pref as "paymentPref",
  o.subtotal_minor as "subtotalMinor", o.discount_minor as "discountMinor",
  o.tax_minor as "taxMinor", o.total_minor as "totalMinor", o.note,
  o.created_at as "createdAt", o.expires_at as "expiresAt",
  o.reject_reason as "rejectReason"`;

export interface PendingOrderRow extends OrderRow {
  tableId: string;
  tableLabel: string;
  deviceSessionId: string | null;
  deviceLabel: string;
  newDevice: boolean;
  minutesWaiting: number;
}

export async function listPendingOrdersForBranch(
  brandId: string,
  branchId: string,
): Promise<PendingOrderRow[]> {
  const { rows } = await pool.query<PendingOrderRow>(
    `select ${STAFF_ORDER_FIELDS}, o.table_id as "tableId", t.label as "tableLabel",
       o.device_session_id as "deviceSessionId", coalesce(ds.label, 'Staff') as "deviceLabel",
       floor(extract(epoch from (now() - o.created_at)) / 60)::int as "minutesWaiting",
       (ts.id is not null and not exists (
         select 1 from orders accepted
         where accepted.table_session_id = ts.id
           and accepted.device_session_id = o.device_session_id
           and accepted.status in ('accepted', 'completed')
       )) as "newDevice"
     from orders o
     join dining_tables t on t.id = o.table_id
     left join device_sessions ds on ds.id = o.device_session_id
     left join table_sessions ts on ts.table_id = o.table_id and ts.status = 'open'
     where o.brand_id = $1 and o.branch_id = $2 and o.status = 'pending'
     order by o.created_at`,
    [brandId, branchId],
  );
  return rows;
}

export async function findOrderByIdForStaff(
  brandId: string,
  branchId: string,
  orderId: string,
): Promise<Order | null> {
  const { rows } = await pool.query<OrderRow>(
    `select ${STAFF_ORDER_FIELDS} from orders o
     where o.id = $1 and o.brand_id = $2 and o.branch_id = $3`,
    [orderId, brandId, branchId],
  );
  return (await hydrate(rows))[0] ?? null;
}

export async function findStaffOrderByIdempotencyKey(
  brandId: string,
  createdBy: string,
  idempotencyKey: string,
): Promise<Order | null> {
  const { rows } = await pool.query<OrderRow>(
    `select ${STAFF_ORDER_FIELDS} from orders o
     where o.brand_id = $1 and o.created_by = $2 and o.idempotency_key = $3
       and o.source = 'staff'`,
    [brandId, createdBy, idempotencyKey],
  );
  return (await hydrate(rows))[0] ?? null;
}

export interface ApprovalRow {
  id: string;
  shortCode: string;
  status: Order['status'];
  expiresAt: Date;
  tableId: string;
  deviceSessionId: string | null;
}

export async function lockOrderForApproval(
  client: PoolClient,
  brandId: string,
  branchId: string,
  orderId: string,
): Promise<ApprovalRow | null> {
  const { rows } = await client.query<ApprovalRow>(
    `select id, short_code as "shortCode", status, expires_at as "expiresAt",
       table_id as "tableId", device_session_id as "deviceSessionId"
     from orders where id = $1 and brand_id = $2 and branch_id = $3 for update`,
    [orderId, brandId, branchId],
  );
  return rows[0] ?? null;
}

export interface TableSessionRef {
  id: string;
  openedAt: Date;
}

/** ON CONFLICT on the partial index makes parallel accepts share one open session (7.3). */
export async function findOrCreateOpenTableSession(
  client: PoolClient,
  brandId: string,
  branchId: string,
  tableId: string,
): Promise<TableSessionRef> {
  await client.query(
    `insert into table_sessions (brand_id, branch_id, table_id, status)
     values ($1, $2, $3, 'open')
     on conflict (table_id) where status = 'open' do nothing`,
    [brandId, branchId, tableId],
  );
  const { rows } = await client.query<TableSessionRef>(
    `select id, opened_at as "openedAt" from table_sessions
     where brand_id = $1 and branch_id = $2 and table_id = $3 and status = 'open'
     for update`,
    [brandId, branchId, tableId],
  );
  if (!rows[0]) throw new Error('open table session vanished after insert');
  return rows[0];
}

export async function setOrderAccepted(
  client: PoolClient,
  orderId: string,
  tableSessionId: string,
  userId: string,
): Promise<void> {
  await client.query(
    `update orders set status = 'accepted', table_session_id = $2,
       accepted_at = now(), accepted_by = $3
     where id = $1`,
    [orderId, tableSessionId, userId],
  );
}

export async function setOrderRejected(
  client: PoolClient,
  orderId: string,
  reason: string,
  userId: string,
): Promise<void> {
  await client.query(
    `update orders set status = 'rejected', rejected_at = now(), rejected_by = $2,
       reject_reason = $3
     where id = $1`,
    [orderId, userId, reason],
  );
}

export async function createTicketsForOrder(
  client: PoolClient,
  brandId: string,
  branchId: string,
  orderId: string,
): Promise<TicketRow[]> {
  const { rows } = await client.query<TicketRow>(
    `insert into order_tickets (brand_id, branch_id, order_id, station, status)
     select distinct $1::uuid, $2::uuid, $3::uuid, station, 'new'
     from order_items where order_id = $3::uuid and voided_at is null
     on conflict (order_id, station) do nothing
     returning id, order_id as "orderId", station, status`,
    [brandId, branchId, orderId],
  );
  return rows;
}

export interface FloorTableRow {
  id: string;
  label: string;
  sessionId: string | null;
  openedAt: Date | null;
  runningTotalMinor: string | null;
  readyCount: number;
}

export async function listFloorTables(
  brandId: string,
  branchId: string,
): Promise<FloorTableRow[]> {
  const { rows } = await pool.query<FloorTableRow>(
    `select t.id, t.label, ts.id as "sessionId", ts.opened_at as "openedAt",
       coalesce(sum(o.total_minor) filter (where o.status in ('accepted', 'completed')), 0)
         as "runningTotalMinor",
       count(ticket.id) filter (where ticket.status = 'ready')::int as "readyCount"
     from dining_tables t
     left join table_sessions ts on ts.table_id = t.id and ts.status = 'open'
     left join orders o on o.table_session_id = ts.id
     left join order_tickets ticket on ticket.order_id = o.id and ticket.status = 'ready'
     where t.brand_id = $1 and t.branch_id = $2 and t.active
     group by t.id, t.label, ts.id, ts.opened_at
     order by t.label`,
    [brandId, branchId],
  );
  return rows;
}

export interface ReadyTicketRow extends TicketRow {
  shortCode: string;
  tableId: string;
  tableLabel: string;
}

export async function listReadyTickets(
  brandId: string,
  branchId: string,
): Promise<ReadyTicketRow[]> {
  const { rows } = await pool.query<ReadyTicketRow>(
    `select tk.id, tk.order_id as "orderId", o.short_code as "shortCode",
       t.id as "tableId", t.label as "tableLabel", tk.station, tk.status
     from order_tickets tk
     join orders o on o.id = tk.order_id
     join dining_tables t on t.id = o.table_id
     where tk.brand_id = $1 and tk.branch_id = $2 and tk.status = 'ready'
     order by o.created_at, tk.station`,
    [brandId, branchId],
  );
  return rows;
}

// ---------------------------------------------------------------------------
// Station screens (7.4, 8.2, screen S3)
// ---------------------------------------------------------------------------

const STATION_TICKET_FIELDS = `
  tk.id, tk.order_id as "orderId", o.short_code as "shortCode",
  coalesce(t.label, '') as "tableLabel", tk.station, tk.status,
  o.created_at as "createdAt",
  floor(extract(epoch from (now() - o.created_at)) / 60)::int as "minutesWaiting"`;

export interface StationTicketRow {
  id: string;
  orderId: string;
  shortCode: string;
  tableLabel: string;
  station: Station;
  status: Order['tickets'][number]['status'];
  createdAt: Date;
  minutesWaiting: number;
}

export interface StationTicketLineRow {
  id: string;
  orderId: string;
  station: Station;
  quantity: number;
  itemName: string;
  sizeName: string;
  note: string | null;
  options: string[];
}

export async function listActiveStationTickets(
  brandId: string,
  branchId: string,
  station: Station | null,
): Promise<StationTicketRow[]> {
  const { rows } = await pool.query<StationTicketRow>(
    `select ${STATION_TICKET_FIELDS}
     from order_tickets tk
     join orders o on o.id = tk.order_id
     join dining_tables t on t.id = o.table_id
     where tk.brand_id = $1 and tk.branch_id = $2
       and tk.status in ('new', 'preparing', 'ready')
       and ($3::text is null or tk.station = $3)
     order by o.created_at, tk.station`,
    [brandId, branchId, station],
  );
  return rows;
}

export async function findStationTicket(
  brandId: string,
  branchId: string,
  ticketId: string,
): Promise<StationTicketRow | null> {
  const { rows } = await pool.query<StationTicketRow>(
    `select ${STATION_TICKET_FIELDS}
     from order_tickets tk
     join orders o on o.id = tk.order_id
     join dining_tables t on t.id = o.table_id
     where tk.id = $1 and tk.brand_id = $2 and tk.branch_id = $3`,
    [ticketId, brandId, branchId],
  );
  return rows[0] ?? null;
}

export async function listStationTicketLines(
  orderIds: string[],
): Promise<StationTicketLineRow[]> {
  if (orderIds.length === 0) return [];
  const { rows } = await pool.query<StationTicketLineRow>(
    `select oi.id, oi.order_id as "orderId", oi.station, oi.quantity,
       oi.item_name as "itemName", oi.size_name as "sizeName", oi.note,
       coalesce(array_agg(oio.option_name order by oio.id)
         filter (where oio.id is not null), '{}') as options
     from order_items oi
     left join order_item_options oio on oio.order_item_id = oi.id
     where oi.order_id = any($1) and oi.voided_at is null
     group by oi.id
     order by oi.id`,
    [orderIds],
  );
  return rows;
}

export interface LockedTicketRow {
  id: string;
  orderId: string;
  station: Station;
  status: Order['tickets'][number]['status'];
  deviceSessionId: string | null;
}

export async function lockTicketForUpdate(
  client: PoolClient,
  brandId: string,
  branchId: string,
  ticketId: string,
): Promise<LockedTicketRow | null> {
  const { rows } = await client.query<LockedTicketRow>(
    `select tk.id, tk.order_id as "orderId", tk.station, tk.status,
       o.device_session_id as "deviceSessionId"
     from order_tickets tk
     join orders o on o.id = tk.order_id
     where tk.id = $1 and tk.brand_id = $2 and tk.branch_id = $3
     for update of tk`,
    [ticketId, brandId, branchId],
  );
  return rows[0] ?? null;
}

export async function setTicketStatus(
  client: PoolClient,
  ticketId: string,
  status: 'preparing' | 'ready' | 'served',
): Promise<void> {
  await client.query(
    `update order_tickets set status = $2,
       preparing_at = case when $2 = 'preparing' then now() else preparing_at end,
       ready_at = case when $2 = 'ready' then now() else ready_at end,
       served_at = case when $2 = 'served' then now() else served_at end
     where id = $1`,
    [ticketId, status],
  );
}

/** 7.4: an accepted order becomes completed when every ticket is served or cancelled. */
export async function completeOrderIfAllTicketsDone(
  client: PoolClient,
  orderId: string,
): Promise<boolean> {
  const { rowCount } = await client.query(
    `update orders set status = 'completed', completed_at = now()
     where id = $1 and status = 'accepted'
       and not exists (
         select 1 from order_tickets
         where order_id = $1 and status not in ('served', 'cancelled')
       )`,
    [orderId],
  );
  return (rowCount ?? 0) > 0;
}

export async function findBranchOrdering(
  brandId: string,
  branchId: string,
): Promise<{ orderingEnabled: boolean; currency: string } | null> {
  const { rows } = await pool.query<{ orderingEnabled: boolean; currency: string }>(
    `select br.ordering_enabled as "orderingEnabled", b.currency
     from branches br join brands b on b.id = br.brand_id
     where br.id = $1 and br.brand_id = $2`,
    [branchId, brandId],
  );
  return rows[0] ?? null;
}

export async function setOrderingEnabled(
  brandId: string,
  branchId: string,
  enabled: boolean,
): Promise<boolean> {
  const { rowCount } = await pool.query(
    'update branches set ordering_enabled = $3 where id = $1 and brand_id = $2',
    [branchId, brandId, enabled],
  );
  return (rowCount ?? 0) > 0;
}

export async function findActiveTableForStaffOrder(
  brandId: string,
  branchId: string,
  tableId: string,
): Promise<{ id: string; label: string } | null> {
  const { rows } = await pool.query<{ id: string; label: string }>(
    `select t.id, t.label from dining_tables t
     join branches br on br.id = t.branch_id and br.active
     join brands b on b.id = t.brand_id and b.active
     where t.id = $1 and t.brand_id = $2 and t.branch_id = $3 and t.active`,
    [tableId, brandId, branchId],
  );
  return rows[0] ?? null;
}
