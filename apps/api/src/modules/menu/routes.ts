import {
  addItemSizeRequestSchema,
  availabilityRequestSchema,
  createCategoryRequestSchema,
  createItemRequestSchema,
  createOptionGroupRequestSchema,
  createOptionRequestSchema,
  reorderCategoriesRequestSchema,
  updateCategoryRequestSchema,
  updateItemRequestSchema,
  updateItemSizeRequestSchema,
  updateOptionGroupRequestSchema,
  updateOptionRequestSchema,
} from '@brewmez/shared';
import type { Request } from 'express';
import { Router } from 'express';
import { z } from 'zod';
import { rejectPasswordChangePending, requirePermission } from '../../middleware/auth.js';
import { ApiError } from '../../middleware/error.js';
import { parse } from '../../validation.js';
import * as service from './service.js';

function requireField(body: object): void {
  if (Object.keys(body).length === 0) {
    throw new ApiError('validation_failed', 'Invalid request', { _: ['Provide at least one field'] });
  }
}

// shortcut: availability is written to the staff member's first branch; R1 has one branch per
// brand. Replace with an explicit branch picker when a brand runs more than one branch.
function branchId(req: Request): string {
  const id = req.staff!.branchIds[0];
  if (!id) throw new ApiError('forbidden', 'No branch is assigned to this user');
  return id;
}

export const adminMenuRouter = Router();
adminMenuRouter.use(rejectPasswordChangePending, requirePermission('menu.edit'));

adminMenuRouter.get('/categories', async (req, res, next) => {
  try {
    res.json({ data: await service.listCategories(req.staff!.brandId) });
  } catch (error) {
    next(error);
  }
});

adminMenuRouter.post('/categories', async (req, res, next) => {
  try {
    const body = parse(createCategoryRequestSchema, req.body);
    res.status(201).json({ data: await service.createCategory(req.staff!.brandId, body) });
  } catch (error) {
    next(error);
  }
});

adminMenuRouter.post('/categories/reorder', async (req, res, next) => {
  try {
    const body = parse(reorderCategoriesRequestSchema, req.body);
    res.json({ data: await service.reorderCategories(req.staff!.brandId, body.ids) });
  } catch (error) {
    next(error);
  }
});

adminMenuRouter.patch('/categories/:id', async (req, res, next) => {
  try {
    const body = parse(updateCategoryRequestSchema, req.body);
    requireField(body);
    res.json({ data: await service.updateCategory(req.staff!.brandId, req.params.id, body) });
  } catch (error) {
    next(error);
  }
});

adminMenuRouter.get('/items', async (req, res, next) => {
  try {
    res.json({ data: await service.listItems(req.staff!.brandId) });
  } catch (error) {
    next(error);
  }
});

adminMenuRouter.post('/items', async (req, res, next) => {
  try {
    const body = parse(createItemRequestSchema, req.body);
    res.status(201).json({ data: await service.createItem(req.staff!.brandId, body) });
  } catch (error) {
    next(error);
  }
});

adminMenuRouter.get('/items/:id', async (req, res, next) => {
  try {
    res.json({ data: await service.getItem(req.staff!.brandId, req.params.id) });
  } catch (error) {
    next(error);
  }
});

adminMenuRouter.patch('/items/:id', async (req, res, next) => {
  try {
    const body = parse(updateItemRequestSchema, req.body);
    requireField(body);
    res.json({ data: await service.updateItem(req.staff!.brandId, req.params.id, body) });
  } catch (error) {
    next(error);
  }
});

adminMenuRouter.post('/items/:id/sizes', async (req, res, next) => {
  try {
    const body = parse(addItemSizeRequestSchema, req.body);
    res
      .status(201)
      .json({ data: await service.addSize(req.staff!.brandId, req.params.id, body) });
  } catch (error) {
    next(error);
  }
});

adminMenuRouter.patch('/sizes/:id', async (req, res, next) => {
  try {
    const body = parse(updateItemSizeRequestSchema, req.body);
    requireField(body);
    res.json({
      data: await service.updateSize(req.staff!.brandId, req.params.id, body, req.staff!.userId),
    });
  } catch (error) {
    next(error);
  }
});

adminMenuRouter.get('/option-groups', async (req, res, next) => {
  try {
    res.json({ data: await service.listOptionGroups(req.staff!.brandId) });
  } catch (error) {
    next(error);
  }
});

adminMenuRouter.post('/option-groups', async (req, res, next) => {
  try {
    const body = parse(createOptionGroupRequestSchema, req.body);
    res.status(201).json({ data: await service.createOptionGroup(req.staff!.brandId, body) });
  } catch (error) {
    next(error);
  }
});

adminMenuRouter.patch('/option-groups/:id', async (req, res, next) => {
  try {
    const body = parse(updateOptionGroupRequestSchema, req.body);
    requireField(body);
    res.json({ data: await service.updateOptionGroup(req.staff!.brandId, req.params.id, body) });
  } catch (error) {
    next(error);
  }
});

adminMenuRouter.post('/option-groups/:id/options', async (req, res, next) => {
  try {
    const body = parse(createOptionRequestSchema, req.body);
    res
      .status(201)
      .json({ data: await service.addOption(req.params.id, req.staff!.brandId, body) });
  } catch (error) {
    next(error);
  }
});

adminMenuRouter.patch('/options/:id', async (req, res, next) => {
  try {
    const body = parse(updateOptionRequestSchema, req.body);
    requireField(body);
    res.json({ data: await service.updateOption(req.staff!.brandId, req.params.id, body) });
  } catch (error) {
    next(error);
  }
});

export const availabilityRouter = Router();
availabilityRouter.use(rejectPasswordChangePending, requirePermission('availability.toggle'));

availabilityRouter.post('/items/:id/availability', async (req, res, next) => {
  try {
    const body = parse(availabilityRequestSchema, req.body);
    await service.setItemAvailability({
      brandId: req.staff!.brandId,
      branchId: branchId(req),
      itemId: req.params.id,
      available: body.available,
      userId: req.staff!.userId,
    });
    res.json({ data: { id: req.params.id, available: body.available } });
  } catch (error) {
    next(error);
  }
});

availabilityRouter.post('/options/:id/availability', async (req, res, next) => {
  try {
    const body = parse(availabilityRequestSchema, req.body);
    await service.setOptionAvailability({
      brandId: req.staff!.brandId,
      branchId: branchId(req),
      optionId: req.params.id,
      available: body.available,
      userId: req.staff!.userId,
    });
    res.json({ data: { id: req.params.id, available: body.available } });
  } catch (error) {
    next(error);
  }
});

const availabilityQuerySchema = z.object({ q: z.string().trim().max(100).optional() }).strict();

availabilityRouter.get('/availability', async (req, res, next) => {
  try {
    const query = parse(availabilityQuerySchema, req.query);
    res.json({
      data: await service.listAvailability(req.staff!.brandId, branchId(req), query.q ?? ''),
    });
  } catch (error) {
    next(error);
  }
});
