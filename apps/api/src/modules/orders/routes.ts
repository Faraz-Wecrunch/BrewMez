import { Router } from 'express';
import { z } from 'zod';
import { authenticateDevice } from '../../middleware/auth-device.js';
import { ApiError } from '../../middleware/error.js';
import * as service from './service.js';

export const customerOrdersRouter = Router();
customerOrdersRouter.use(authenticateDevice);

function idempotencyKey(header: string | undefined): string {
  const key = header?.trim();
  if (!key || key.length > 200) {
    throw new ApiError('validation_failed', 'Invalid request', {
      idempotencyKey: ['An Idempotency-Key header is required'],
    });
  }
  return key;
}

function orderId(value: string): string {
  const parsed = z.uuid().safeParse(value);
  if (!parsed.success) throw new ApiError('not_found', 'Order not found');
  return parsed.data;
}

customerOrdersRouter.post('/orders', async (req, res, next) => {
  try {
    const result = await service.placeOrder(
      req.device!,
      idempotencyKey(req.header('idempotency-key')),
      req.body,
    );
    res.status(result.created ? 201 : 200).json({ data: result.order });
  } catch (error) {
    next(error);
  }
});

customerOrdersRouter.get('/orders', async (req, res, next) => {
  try {
    res.json({ data: await service.listOrders(req.device!) });
  } catch (error) {
    next(error);
  }
});

customerOrdersRouter.get('/orders/:id', async (req, res, next) => {
  try {
    res.json({ data: await service.getOrder(req.device!, orderId(req.params.id)) });
  } catch (error) {
    next(error);
  }
});

customerOrdersRouter.post('/orders/:id/cancel', async (req, res, next) => {
  try {
    res.json({ data: await service.cancelOrder(req.device!, orderId(req.params.id)) });
  } catch (error) {
    next(error);
  }
});

// 7.5: the running bill is readable only by a device with an accepted order in the session.
customerOrdersRouter.get('/bill', async (req, res, next) => {
  try {
    res.json({ data: await service.getCustomerBill(req.device!) });
  } catch (error) {
    next(error);
  }
});
