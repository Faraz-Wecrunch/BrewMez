import { orderingRequestSchema } from '@brewmez/shared';
import { Router } from 'express';
import {
  currentBranchId,
  rejectPasswordChangePending,
  requirePermission,
} from '../../middleware/auth.js';
import { ApiError } from '../../middleware/error.js';
import { parse } from '../../validation.js';
import { getMenuForStaff } from '../customer/service.js';
import * as service from './service.js';

/**
 * Staff approval, floor data and staff-entered orders (8.2). Every route here is floor work:
 * floor, manager and owner (7.3, 7.4, 16.3, 16.5).
 */
export const staffOrdersRouter = Router();
staffOrdersRouter.use(
  rejectPasswordChangePending,
  requirePermission('order.accept_reject'),
);

/** S6 is its own router so the route declares `device.block`, not the approval action. */
export const staffDevicesRouter = Router();
staffDevicesRouter.use(rejectPasswordChangePending, requirePermission('device.block'));

staffDevicesRouter.post('/devices/block', async (req, res, next) => {
  try {
    await service.blockDevice(req.staff!, currentBranchId(req), req.body);
    res.json({ data: { ok: true } });
  } catch (error) {
    next(error);
  }
});

function idempotencyKey(header: string | undefined): string {
  const key = header?.trim();
  if (!key || key.length > 200) {
    throw new ApiError('validation_failed', 'Invalid request', {
      idempotencyKey: ['An Idempotency-Key header is required'],
    });
  }
  return key;
}

staffOrdersRouter.get('/floor', async (req, res, next) => {
  try {
    res.json({ data: await service.getFloor(req.staff!, currentBranchId(req)) });
  } catch (error) {
    next(error);
  }
});

// S7 (16.5): the menu for staff-entered orders, same payload as the customer menu.
staffOrdersRouter.get('/menu', async (req, res, next) => {
  try {
    res.json({ data: await getMenuForStaff(req.staff!.brandId, currentBranchId(req)) });
  } catch (error) {
    next(error);
  }
});

// GET /orders/:id backs "View full order" on S2 and the S8 detail (16.13 item 3).
// 16.7: history must be registered before /orders/:id, or Express treats "history" as an id.
staffOrdersRouter.get('/orders/history', async (req, res, next) => {
  try {
    res.json({
      data: await service.getOrderHistory(req.staff!, currentBranchId(req), req.query),
    });
  } catch (error) {
    next(error);
  }
});

staffOrdersRouter.get('/orders/:id', async (req, res, next) => {
  try {
    res.json({
      data: await service.getOrderDetailForStaff(req.staff!, currentBranchId(req), req.params.id),
    });
  } catch (error) {
    next(error);
  }
});

staffOrdersRouter.post('/orders/:id/accept', async (req, res, next) => {
  try {
    res.json({
      data: await service.acceptOrder(req.staff!, currentBranchId(req), req.params.id),
    });
  } catch (error) {
    next(error);
  }
});

staffOrdersRouter.post('/orders/:id/reject', async (req, res, next) => {
  try {
    res.json({
      data: await service.rejectOrder(
        req.staff!,
        currentBranchId(req),
        req.params.id,
        req.body,
      ),
    });
  } catch (error) {
    next(error);
  }
});

// 16.5: staff-entered orders skip the device, block, cap and ordering checks.
staffOrdersRouter.post('/orders', async (req, res, next) => {
  try {
    const result = await service.placeStaffOrder(
      req.staff!,
      currentBranchId(req),
      idempotencyKey(req.header('idempotency-key')),
      req.body,
    );
    res.status(result.created ? 201 : 200).json({ data: result.order });
  } catch (error) {
    next(error);
  }
});

// 16.3: the manual pause switch on S2.
staffOrdersRouter.post('/ordering', async (req, res, next) => {
  try {
    const body = parse(orderingRequestSchema, req.body);
    await service.setOrdering(req.staff!, currentBranchId(req), body.enabled);
    res.json({ data: { ok: true } });
  } catch (error) {
    next(error);
  }
});

// ---------------------------------------------------------------------------
// S4 billing and 16.4 reopen (7.5, 16.4, 16.12)
// ---------------------------------------------------------------------------

staffOrdersRouter.get('/tables/:id/bill', async (req, res, next) => {
  try {
    res.json({
      data: await service.getStaffBill(req.staff!, currentBranchId(req), req.params.id),
    });
  } catch (error) {
    next(error);
  }
});

staffOrdersRouter.post('/order-items/:id/void', async (req, res, next) => {
  try {
    res.json({
      data: await service.voidOrderLine(
        req.staff!,
        currentBranchId(req),
        req.params.id,
        req.body,
      ),
    });
  } catch (error) {
    next(error);
  }
});

staffOrdersRouter.get('/table-sessions/recent', async (req, res, next) => {
  try {
    res.json({
      data: await service.listRecentlyClosed(req.staff!, currentBranchId(req)),
    });
  } catch (error) {
    next(error);
  }
});

staffOrdersRouter.post('/table-sessions/:id/close', async (req, res, next) => {
  try {
    res.json({
      data: await service.closeTable(
        req.staff!,
        currentBranchId(req),
        req.params.id,
        req.body,
      ),
    });
  } catch (error) {
    next(error);
  }
});

staffOrdersRouter.post('/table-sessions/:id/reopen', async (req, res, next) => {
  try {
    res.json({
      data: await service.reopenTable(req.staff!, currentBranchId(req), req.params.id),
    });
  } catch (error) {
    next(error);
  }
});
