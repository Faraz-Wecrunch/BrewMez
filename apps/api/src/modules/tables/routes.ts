import { createTableRequestSchema, updateTableRequestSchema } from '@brewmez/shared';
import { Router } from 'express';
import {
  currentBranchId,
  rejectPasswordChangePending,
  requirePermission,
} from '../../middleware/auth.js';
import { ApiError } from '../../middleware/error.js';
import { parse } from '../../validation.js';
import * as service from './service.js';

export const adminTablesRouter = Router();
adminTablesRouter.use(rejectPasswordChangePending, requirePermission('tables.manage'));

adminTablesRouter.get('/tables', async (req, res, next) => {
  try {
    res.json({
      data: await service.listTables(req.staff!.brandId, currentBranchId(req)),
    });
  } catch (error) {
    next(error);
  }
});

adminTablesRouter.post('/tables', async (req, res, next) => {
  try {
    const body = parse(createTableRequestSchema, req.body);
    res.status(201).json({
      data: await service.createTable({
        brandId: req.staff!.brandId,
        branchId: currentBranchId(req),
        label: body.label,
        actorId: req.staff!.userId,
      }),
    });
  } catch (error) {
    next(error);
  }
});

adminTablesRouter.patch('/tables/:id', async (req, res, next) => {
  try {
    const body = parse(updateTableRequestSchema, req.body);
    if (Object.keys(body).length === 0) {
      throw new ApiError('validation_failed', 'Invalid request', {
        _: ['Provide at least one field'],
      });
    }
    res.json({
      data: await service.updateTable({
        brandId: req.staff!.brandId,
        branchId: currentBranchId(req),
        id: req.params.id,
        ...body,
        actorId: req.staff!.userId,
      }),
    });
  } catch (error) {
    next(error);
  }
});

adminTablesRouter.post('/tables/:id/rotate-qr', async (req, res, next) => {
  try {
    res.json({
      data: await service.rotateQr({
        brandId: req.staff!.brandId,
        branchId: currentBranchId(req),
        id: req.params.id,
        actorId: req.staff!.userId,
      }),
    });
  } catch (error) {
    next(error);
  }
});

adminTablesRouter.get('/tables/:id/qr.png', async (req, res, next) => {
  try {
    const { label, png } = await service.tableQrPng(
      req.staff!.brandId,
      currentBranchId(req),
      req.params.id,
    );
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Disposition', `inline; filename="${label}-qr.png"`);
    res.type('png').send(png);
  } catch (error) {
    next(error);
  }
});
