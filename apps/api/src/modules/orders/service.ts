import type {
  Floor,
  FloorPendingOrder,
  FloorReadyTicket,
  FloorTable,
  Order,
  PlaceOrderRequest,
  RejectOrderRequest,
  StaffOrderRequest,
  Station,
  StationTicket,
} from '@brewmez/shared';
import {
  can,
  placeOrderRequestSchema,
  rejectOrderRequestSchema,
  staffOrderRequestSchema,
  ticketStatusRequestSchema,
} from '@brewmez/shared';
import type { StaffContext } from '../../middleware/auth.js';
import { audit, writeAudit } from '../../audit.js';
import { withTransaction } from '../../db/tx.js';
import { ApiError } from '../../middleware/error.js';
import { notifyBranch, notifyBranchDevices, notifyDevice } from '../../realtime/notify.js';
import { parse } from '../../validation.js';
import { checkOrderLimit, recordOrderCreated } from '../customer/device-limit.js';
import { getOrderingState } from '../customer/ordering.js';
import type { DeviceSessionRow } from '../customer/repository.js';
import { isDeviceBlocked } from '../customer/repository.js';
import * as repository from './repository.js';

export interface PlaceOrderResult {
  created: boolean;
  order: Order;
}

type OrderLineInput = PlaceOrderRequest['items'][number];

/** Steps 6 to 9 of 7.2, shared by customer orders and staff-entered orders (16.5). */
async function buildLines(
  brandId: string,
  branchId: string,
  items: OrderLineInput[],
): Promise<{ lines: repository.NewOrderLine[]; subtotalMinor: number }> {
  const itemIds = [...new Set(items.map((line) => line.itemId))];
  const itemsFound = await repository.loadOrderableItems(brandId, itemIds);
  const itemById = new Map(itemsFound.map((item) => [item.id, item]));
  const badItemIds = itemIds.filter((id) => !itemById.has(id));
  if (badItemIds.length > 0) {
    throw new ApiError('item_invalid', 'An item is no longer on the menu', { itemId: badItemIds });
  }

  const sizeIds = [...new Set(items.map((line) => line.sizeId))];
  const sizes = await repository.loadOrderableSizes(brandId, sizeIds);
  const sizeById = new Map(sizes.map((size) => [size.id, size]));
  const badSizeIds = items
    .filter((line) => {
      const size = sizeById.get(line.sizeId);
      return !size || size.itemId !== line.itemId;
    })
    .map((line) => line.sizeId);
  if (badSizeIds.length > 0) {
    throw new ApiError('size_invalid', 'A size is no longer available', { sizeId: badSizeIds });
  }

  const [groups, attached] = await Promise.all([
    repository.loadAttachedGroups(brandId, itemIds),
    repository.loadAttachedOptions(brandId, itemIds),
  ]);
  const optionById = new Map(attached.map((option) => [option.optionId, option]));
  const groupsByItem = new Map<string, repository.AttachedGroupRow[]>();
  for (const group of groups) {
    const list = groupsByItem.get(group.itemId);
    if (list) list.push(group);
    else groupsByItem.set(group.itemId, [group]);
  }

  const badOptionIds: string[] = [];
  for (const line of items) {
    for (const optionId of line.optionIds) {
      const option = optionById.get(optionId);
      if (!option || option.itemId !== line.itemId) badOptionIds.push(optionId);
    }
  }
  if (badOptionIds.length > 0) {
    throw new ApiError('option_invalid', 'An option is no longer available', {
      optionId: [...new Set(badOptionIds)],
    });
  }

  const chosenOptionIds = [...new Set(items.flatMap((line) => line.optionIds))];
  const unavailableItems = await repository.unavailableItemIds(branchId, itemIds);
  if (unavailableItems.length > 0) {
    throw new ApiError('item_unavailable', 'An item is sold out', { itemIds: unavailableItems });
  }
  const unavailableOptions = await repository.unavailableOptionIds(branchId, chosenOptionIds);
  if (unavailableOptions.length > 0) {
    throw new ApiError('option_unavailable', 'An option is sold out', {
      optionIds: unavailableOptions,
    });
  }

  const lines: repository.NewOrderLine[] = [];
  let subtotalMinor = 0;

  for (const line of items) {
    const item = itemById.get(line.itemId)!;
    const size = sizeById.get(line.sizeId)!;

    const seen = new Set<string>();
    for (const optionId of line.optionIds) {
      if (seen.has(optionId)) {
        const option = optionById.get(optionId)!;
        throw new ApiError('option_rules_violated', 'The same option was chosen twice', {
          groupId: [option.groupId],
        });
      }
      seen.add(optionId);
    }

    const chosen = line.optionIds.map((optionId) => optionById.get(optionId)!);
    const counts = new Map<string, number>();
    for (const option of chosen) {
      counts.set(option.groupId, (counts.get(option.groupId) ?? 0) + 1);
    }

    for (const group of groupsByItem.get(line.itemId) ?? []) {
      const count = counts.get(group.groupId) ?? 0;
      if (count < group.minSelect || count > group.maxSelect) {
        throw new ApiError('option_rules_violated', 'The options for this item are invalid', {
          groupId: [group.groupId],
        });
      }
    }

    const unitPriceMinor =
      Number(size.priceMinor) +
      chosen.reduce((sum, option) => sum + Number(option.priceDeltaMinor), 0);
    const lineTotalMinor = unitPriceMinor * line.quantity;
    subtotalMinor += lineTotalMinor;

    lines.push({
      itemId: line.itemId,
      sizeId: line.sizeId,
      itemName: item.name,
      sizeName: size.name,
      unitPriceMinor,
      quantity: line.quantity,
      lineTotalMinor,
      station: item.station as Station,
      note: line.note ?? null,
      options: chosen.map((option) => ({
        optionId: option.optionId,
        name: option.name,
        priceDeltaMinor: Number(option.priceDeltaMinor),
      })),
    });
  }

  return { lines, subtotalMinor };
}

function notifyOrder(
  branchId: string,
  deviceSessionId: string | null | undefined,
  event: 'order.created' | 'order.updated',
  orderId: string,
  status?: Order['status'],
): void {
  const data = status ? { orderId, status } : { orderId };
  notifyBranch(branchId, event, data);
  notifyDevice(deviceSessionId, event, data);
}

function notifyTickets(
  branchId: string,
  orderId: string,
  tickets: { id: string; station: Station; status: string }[],
): void {
  for (const ticket of tickets) {
    notifyBranch(branchId, 'ticket.updated', {
      ticketId: ticket.id,
      orderId,
      station: ticket.station,
      status: ticket.status,
    });
  }
}

/**
 * Section 7.2 plus 16.3 step 1b. The steps run in order and the first failure returns its error
 * code. Body validation comes after the idempotency lookup so a retried request returns the order.
 */
export async function placeOrder(
  device: DeviceSessionRow,
  idempotencyKey: string,
  body: unknown,
): Promise<PlaceOrderResult> {
  const ordering = getOrderingState({
    orderingEnabled: device.orderingEnabled,
    openingHours: device.openingHours,
    timeZone: device.timezone,
  });
  if (!ordering.open) throw new ApiError('ordering_closed', ordering.message);

  if (await isDeviceBlocked(device.branchId, device.clientDeviceId)) {
    throw new ApiError('device_blocked', 'Ordering is not available on this device');
  }

  const existing = await repository.findOrderByIdempotencyKey(device.sessionId, idempotencyKey);
  if (existing) return { created: false, order: existing };

  const input: PlaceOrderRequest = parse(placeOrderRequestSchema, body);

  if (await repository.hasPendingOrder(device.sessionId)) {
    throw new ApiError('pending_limit', 'You already have an order waiting for confirmation');
  }

  const orderLimit = checkOrderLimit(device.sessionId);
  if (!orderLimit.allowed) {
    throw new ApiError(
      'rate_limited',
      'Too many orders, please ask staff',
      undefined,
      orderLimit.retryAfterSeconds,
    );
  }

  const { lines, subtotalMinor } = await buildLines(device.brandId, device.branchId, input.items);

  // Section 16.12: tax depends on the payment method and is added at payment time, not here.
  const taxMinor = 0;
  const totalMinor = subtotalMinor + taxMinor;

  if (totalMinor > Number(device.maxOrderTotalMinor)) {
    throw new ApiError(
      'order_cap_exceeded',
      'Orders this large need staff, please ask at the counter',
    );
  }

  let inserted: { orderId: string; shortCode: string };
  try {
    inserted = await withTransaction((client) =>
      repository.insertOrder(client, {
        brandId: device.brandId,
        branchId: device.branchId,
        tableId: device.tableId,
        deviceSessionId: device.sessionId,
        idempotencyKey,
        paymentPref: input.paymentPref,
        note: input.note ?? null,
        subtotalMinor,
        totalMinor,
        currency: device.currency,
        pendingOrderTtlMin: device.pendingOrderTtlMin,
        businessDayCutoffHour: device.businessDayCutoffHour,
        timezone: device.timezone,
        lines,
      }),
    );
  } catch (error) {
    const dbError = error as { code?: string; constraint?: string };
    if (dbError.code === '23505') {
      if (dbError.constraint === 'orders_one_pending_per_device') {
        throw new ApiError('pending_limit', 'You already have an order waiting for confirmation');
      }
      if (dbError.constraint === 'orders_device_session_id_idempotency_key_key') {
        const retried = await repository.findOrderByIdempotencyKey(
          device.sessionId,
          idempotencyKey,
        );
        if (retried) return { created: false, order: retried };
      }
    }
    throw error;
  }

  recordOrderCreated(device.sessionId);

  const order = await repository.findOrderByIdForDevice(inserted.orderId, device.sessionId);
  if (!order) throw new Error('order vanished after insert');

  await audit({
    brandId: device.brandId,
    branchId: device.branchId,
    actorType: 'device',
    actorId: device.sessionId,
    action: 'order.created',
    entityType: 'order',
    entityId: order.id,
    meta: {
      shortCode: inserted.shortCode,
      totalMinor: order.totalMinor,
      paymentPref: order.paymentPref,
      lineCount: order.items.length,
    },
  });

  notifyOrder(device.branchId, device.sessionId, 'order.created', order.id);
  return { created: true, order };
}

export function listOrders(device: DeviceSessionRow): Promise<Order[]> {
  return repository.listOrdersForDevice(device.sessionId);
}

export async function getOrder(device: DeviceSessionRow, orderId: string): Promise<Order> {
  const order = await repository.findOrderByIdForDevice(orderId, device.sessionId);
  if (!order) throw new ApiError('not_found', 'Order not found');
  return order;
}

/** Section 7.4: the customer can cancel only while the order is pending. */
export async function cancelOrder(device: DeviceSessionRow, orderId: string): Promise<Order> {
  const order = await repository.findOrderByIdForDevice(orderId, device.sessionId);
  if (!order) throw new ApiError('not_found', 'Order not found');
  if (order.status !== 'pending') {
    throw new ApiError('invalid_transition', 'This order can no longer be cancelled');
  }

  const cancelled = await repository.cancelPendingOrder(orderId, device.sessionId);
  if (!cancelled) {
    throw new ApiError('invalid_transition', 'This order can no longer be cancelled');
  }

  await audit({
    brandId: device.brandId,
    branchId: device.branchId,
    actorType: 'device',
    actorId: device.sessionId,
    action: 'order.cancelled',
    entityType: 'order',
    entityId: orderId,
    meta: { shortCode: order.shortCode },
  });

  const updated = await repository.findOrderByIdForDevice(orderId, device.sessionId);
  if (!updated) throw new Error('order vanished after cancel');
  notifyOrder(device.branchId, device.sessionId, 'order.updated', orderId, 'cancelled');
  return updated;
}

// ---------------------------------------------------------------------------
// Staff approval and floor (7.3, 7.4, 8.2, 16.3 and 16.5)
// ---------------------------------------------------------------------------

export async function getFloor(staff: StaffContext, branchId: string): Promise<Floor> {
  const branch = await repository.findBranchOrdering(staff.brandId, branchId);
  if (!branch) throw new ApiError('not_found', 'Branch not found');

  const [pendingRows, tableRows, readyRows] = await Promise.all([
    repository.listPendingOrdersForBranch(staff.brandId, branchId),
    repository.listFloorTables(staff.brandId, branchId),
    repository.listReadyTickets(staff.brandId, branchId),
  ]);
  const orders = await repository.hydrate(pendingRows);

  const rowsById = new Map(pendingRows.map((row) => [row.id, row]));
  const pending: FloorPendingOrder[] = orders.map((order) => {
    const row = rowsById.get(order.id)!;
    return {
      ...order,
      tableId: row.tableId,
      tableLabel: row.tableLabel,
      deviceSessionId: row.deviceSessionId,
      deviceLabel: row.deviceLabel,
      newDevice: row.newDevice,
      minutesWaiting: row.minutesWaiting,
    };
  });
  const tables: FloorTable[] = tableRows.map((row) => ({
    id: row.id,
    label: row.label,
    state: row.readyCount > 0 ? 'ready' : row.sessionId ? 'occupied' : 'empty',
    runningTotalMinor: Number(row.runningTotalMinor ?? 0),
    minutesOpen: row.openedAt
      ? Math.max(0, Math.floor((Date.now() - row.openedAt.getTime()) / 60_000))
      : null,
    readyCount: row.readyCount,
  }));
  const readyTickets: FloorReadyTicket[] = readyRows.map((row) => ({
    id: row.id,
    orderId: row.orderId,
    shortCode: row.shortCode,
    tableId: row.tableId,
    tableLabel: row.tableLabel,
    station: row.station,
    status: row.status,
  }));

  return {
    orderingEnabled: branch.orderingEnabled,
    currency: branch.currency,
    pending,
    tables,
    readyTickets,
  };
}

async function buildStationTickets(
  rows: repository.StationTicketRow[],
): Promise<StationTicket[]> {
  const lines = await repository.listStationTicketLines([
    ...new Set(rows.map((row) => row.orderId)),
  ]);
  return rows.map((row) => ({
    id: row.id,
    orderId: row.orderId,
    shortCode: row.shortCode,
    tableLabel: row.tableLabel,
    station: row.station,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
    minutesWaiting: row.minutesWaiting,
    items: lines
      .filter((line) => line.orderId === row.orderId && line.station === row.station)
      .map((line) => ({
        id: line.id,
        quantity: line.quantity,
        itemName: line.itemName,
        sizeName: line.sizeName,
        note: line.note,
        options: line.options,
      })),
  }));
}

/** 8.2: bar and kitchen are pinned to their own station; floor and up may pass either. */
export async function listStationTickets(
  staff: StaffContext,
  branchId: string,
  station: Station | undefined,
): Promise<StationTicket[]> {
  const own = staff.role === 'bar' || staff.role === 'kitchen' ? staff.role : null;
  const rows = await repository.listActiveStationTickets(
    staff.brandId,
    branchId,
    own ?? station ?? null,
  );
  return buildStationTickets(rows);
}

const TICKET_RANK: Record<string, number> = {
  new: 0,
  preparing: 1,
  ready: 2,
  served: 3,
};

/** 7.4: forward steps only. Bar and kitchen move their own station; floor only serves. */
function ticketMoveAllowed(
  role: StaffContext['role'],
  from: string,
  to: 'preparing' | 'ready' | 'served',
): boolean {
  if (!(from in TICKET_RANK) || from === 'served' || from === 'cancelled') return false;
  if (role === 'owner' || role === 'manager') return TICKET_RANK[to]! > TICKET_RANK[from]!;
  if (role === 'bar' || role === 'kitchen') {
    return (to === 'preparing' || to === 'ready') && TICKET_RANK[to]! > TICKET_RANK[from]!;
  }
  if (role === 'floor') return from === 'ready' && to === 'served';
  return false;
}

export async function setTicketStatus(
  staff: StaffContext,
  branchId: string,
  ticketId: string,
  body: unknown,
): Promise<StationTicket> {
  const input = parse(ticketStatusRequestSchema, body);
  const moved = await withTransaction(async (client) => {
    const ticket = await repository.lockTicketForUpdate(
      client,
      staff.brandId,
      branchId,
      ticketId,
    );
    if (!ticket) throw new ApiError('not_found', 'Ticket not found');

    const action = input.to === 'served' ? 'ticket.serve' : 'ticket.preparing_ready';
    if (!can(staff.role, action)) {
      throw new ApiError('forbidden', 'You do not have access to this action');
    }
    if ((staff.role === 'bar' || staff.role === 'kitchen') && ticket.station !== staff.role) {
      throw new ApiError('forbidden', 'This ticket belongs to another station');
    }
    if (!ticketMoveAllowed(staff.role, ticket.status, input.to)) {
      throw new ApiError('invalid_transition', 'This ticket cannot move to that state');
    }

    await repository.setTicketStatus(client, ticketId, input.to);
    const completed =
      input.to === 'served'
        ? await repository.completeOrderIfAllTicketsDone(client, ticket.orderId)
        : false;
    return { ticket, completed };
  });

  notifyBranch(branchId, 'ticket.updated', {
    ticketId,
    orderId: moved.ticket.orderId,
    station: moved.ticket.station,
    status: input.to,
  });
  if (moved.completed) {
    notifyOrder(branchId, moved.ticket.deviceSessionId, 'order.updated', moved.ticket.orderId, 'completed');
  }

  const row = await repository.findStationTicket(staff.brandId, branchId, ticketId);
  if (!row) throw new Error('ticket vanished after status change');
  return (await buildStationTickets([row]))[0]!;
}

export async function getOrderForStaff(  staff: StaffContext,
  branchId: string,
  orderId: string,
): Promise<Order> {
  const order = await repository.findOrderByIdForStaff(staff.brandId, branchId, orderId);
  if (!order) throw new ApiError('not_found', 'Order not found');
  return order;
}

/** 7.3: one transaction locks the order and the table session, so parallel accepts cannot split. */
export async function acceptOrder(
  staff: StaffContext,
  branchId: string,
  orderId: string,
): Promise<Order> {
  const approved = await withTransaction(async (client) => {
    const row = await repository.lockOrderForApproval(client, staff.brandId, branchId, orderId);
    if (!row) throw new ApiError('not_found', 'Order not found');
    if (row.status !== 'pending') {
      throw new ApiError('order_not_pending', 'This order is no longer pending');
    }
    if (new Date(row.expiresAt).getTime() <= Date.now()) {
      throw new ApiError('order_expired', 'This order expired before it was accepted');
    }

    const session = await repository.findOrCreateOpenTableSession(
      client,
      staff.brandId,
      branchId,
      row.tableId,
    );
    await repository.setOrderAccepted(client, orderId, session.id, staff.userId);
    const tickets = await repository.createTicketsForOrder(
      client,
      staff.brandId,
      branchId,
      orderId,
    );
    await writeAudit(client, {
      brandId: staff.brandId,
      branchId,
      actorType: 'staff',
      actorId: staff.userId,
      action: 'order.accepted',
      entityType: 'order',
      entityId: orderId,
      meta: { shortCode: row.shortCode, tableSessionId: session.id, ticketCount: tickets.length },
    });
    return { ...row, tableSessionId: session.id, tickets };
  });

  const order = await repository.findOrderByIdForStaff(staff.brandId, branchId, orderId);
  if (!order) throw new Error('order vanished after accept');
  notifyOrder(branchId, approved.deviceSessionId, 'order.updated', orderId, 'accepted');
  notifyTickets(branchId, orderId, approved.tickets);
  notifyBranch(branchId, 'table.updated', { tableId: approved.tableId });
  return order;
}

export async function rejectOrder(
  staff: StaffContext,
  branchId: string,
  orderId: string,
  body: unknown,
): Promise<Order> {
  const input: RejectOrderRequest = parse(rejectOrderRequestSchema, body);
  const rejected = await withTransaction(async (client) => {
    const row = await repository.lockOrderForApproval(client, staff.brandId, branchId, orderId);
    if (!row) throw new ApiError('not_found', 'Order not found');
    if (row.status !== 'pending') {
      throw new ApiError('order_not_pending', 'This order is no longer pending');
    }
    if (new Date(row.expiresAt).getTime() <= Date.now()) {
      throw new ApiError('order_expired', 'This order expired before it was rejected');
    }
    await repository.setOrderRejected(client, orderId, input.reason, staff.userId);
    await writeAudit(client, {
      brandId: staff.brandId,
      branchId,
      actorType: 'staff',
      actorId: staff.userId,
      action: 'order.rejected',
      entityType: 'order',
      entityId: orderId,
      meta: { shortCode: row.shortCode, reason: input.reason, note: input.note ?? null },
    });
    return row;
  });

  const order = await repository.findOrderByIdForStaff(staff.brandId, branchId, orderId);
  if (!order) throw new Error('order vanished after reject');
  notifyOrder(branchId, rejected.deviceSessionId, 'order.updated', orderId, 'rejected');
  return order;
}

export async function placeStaffOrder(
  staff: StaffContext,
  branchId: string,
  idempotencyKey: string,
  body: unknown,
): Promise<PlaceOrderResult> {
  const input: StaffOrderRequest = parse(staffOrderRequestSchema, body);
  const existing = await repository.findStaffOrderByIdempotencyKey(
    staff.brandId,
    staff.userId,
    idempotencyKey,
  );
  if (existing) return { created: false, order: existing };

  const table = await repository.findActiveTableForStaffOrder(
    staff.brandId,
    branchId,
    input.tableId,
  );
  if (!table) throw new ApiError('not_found', 'Table not found');
  const branch = await repository.findBranchOrdering(staff.brandId, branchId);
  if (!branch) throw new ApiError('not_found', 'Branch not found');

  const { lines, subtotalMinor } = await buildLines(staff.brandId, branchId, input.items);
  const totalMinor = subtotalMinor;

  const inserted = await withTransaction(async (client) => {
    const session = await repository.findOrCreateOpenTableSession(
      client,
      staff.brandId,
      branchId,
      table.id,
    );
    const orderInsert = await repository.insertOrder(client, {
      brandId: staff.brandId,
      branchId,
      tableId: table.id,
      deviceSessionId: null,
      idempotencyKey,
      paymentPref: input.paymentPref,
      note: input.note ?? null,
      subtotalMinor,
      totalMinor,
      currency: branch.currency,
      pendingOrderTtlMin: 10,
      businessDayCutoffHour: 4,
      timezone: 'Asia/Karachi',
      lines,
      source: 'staff',
      status: 'accepted',
      createdBy: staff.userId,
      acceptedBy: staff.userId,
      tableSessionId: session.id,
    });
    const tickets = await repository.createTicketsForOrder(
      client,
      staff.brandId,
      branchId,
      orderInsert.orderId,
    );
    await writeAudit(client, {
      brandId: staff.brandId,
      branchId,
      actorType: 'staff',
      actorId: staff.userId,
      action: 'order.created_by_staff',
      entityType: 'order',
      entityId: orderInsert.orderId,
      meta: { shortCode: orderInsert.shortCode, tableId: table.id, ticketCount: tickets.length },
    });
    return { ...orderInsert, tableId: table.id, tickets };
  });

  const order = await repository.findOrderByIdForStaff(staff.brandId, branchId, inserted.orderId);
  if (!order) throw new Error('order vanished after staff insert');
  notifyOrder(branchId, null, 'order.created', order.id);
  notifyOrder(branchId, null, 'order.updated', order.id, 'accepted');
  notifyTickets(branchId, order.id, inserted.tickets);
  notifyBranch(branchId, 'table.updated', { tableId: inserted.tableId });
  return { created: true, order };
}

export async function setOrdering(
  staff: StaffContext,
  branchId: string,
  enabled: boolean,
): Promise<void> {
  const updated = await repository.setOrderingEnabled(staff.brandId, branchId, enabled);
  if (!updated) throw new ApiError('not_found', 'Branch not found');
  notifyBranch(branchId, 'menu.changed', { enabled });
  await notifyBranchDevices(staff.brandId, branchId, 'menu.changed', { enabled });
}
