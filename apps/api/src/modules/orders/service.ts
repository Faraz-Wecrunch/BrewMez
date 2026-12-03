import type { Order, PlaceOrderRequest, Station } from '@brewmez/shared';
import { placeOrderRequestSchema } from '@brewmez/shared';
import { audit } from '../../audit.js';
import { withTransaction } from '../../db/tx.js';
import { ApiError } from '../../middleware/error.js';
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

  const itemIds = [...new Set(input.items.map((line) => line.itemId))];
  const items = await repository.loadOrderableItems(device.brandId, itemIds);
  const itemById = new Map(items.map((item) => [item.id, item]));
  const badItemIds = itemIds.filter((id) => !itemById.has(id));
  if (badItemIds.length > 0) {
    throw new ApiError('item_invalid', 'An item is no longer on the menu', { itemId: badItemIds });
  }

  const sizeIds = [...new Set(input.items.map((line) => line.sizeId))];
  const sizes = await repository.loadOrderableSizes(device.brandId, sizeIds);
  const sizeById = new Map(sizes.map((size) => [size.id, size]));
  const badSizeIds = input.items
    .filter((line) => {
      const size = sizeById.get(line.sizeId);
      return !size || size.itemId !== line.itemId;
    })
    .map((line) => line.sizeId);
  if (badSizeIds.length > 0) {
    throw new ApiError('size_invalid', 'A size is no longer available', { sizeId: badSizeIds });
  }

  const [groups, attached] = await Promise.all([
    repository.loadAttachedGroups(device.brandId, itemIds),
    repository.loadAttachedOptions(device.brandId, itemIds),
  ]);
  const optionById = new Map(attached.map((option) => [option.optionId, option]));
  const groupsByItem = new Map<string, repository.AttachedGroupRow[]>();
  for (const group of groups) {
    const list = groupsByItem.get(group.itemId);
    if (list) list.push(group);
    else groupsByItem.set(group.itemId, [group]);
  }

  const badOptionIds: string[] = [];
  for (const line of input.items) {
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

  const chosenOptionIds = [...new Set(input.items.flatMap((line) => line.optionIds))];
  const unavailableItems = await repository.unavailableItemIds(device.branchId, itemIds);
  if (unavailableItems.length > 0) {
    throw new ApiError('item_unavailable', 'An item is sold out', { itemIds: unavailableItems });
  }
  const unavailableOptions = await repository.unavailableOptionIds(
    device.branchId,
    chosenOptionIds,
  );
  if (unavailableOptions.length > 0) {
    throw new ApiError('option_unavailable', 'An option is sold out', {
      optionIds: unavailableOptions,
    });
  }

  const lines: repository.NewOrderLine[] = [];
  let subtotalMinor = 0;

  for (const line of input.items) {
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
  return updated;
}
