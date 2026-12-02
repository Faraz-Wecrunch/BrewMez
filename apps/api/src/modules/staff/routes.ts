import type { StaffRole } from '@brewmez/shared';
import { can, createUserRequestSchema, updateUserRequestSchema } from '@brewmez/shared';
import type { Request } from 'express';
import { Router } from 'express';
import { rejectPasswordChangePending, requirePermission } from '../../middleware/auth.js';
import { ApiError } from '../../middleware/error.js';
import { parse } from '../../validation.js';
import * as service from './service.js';

/** Section 8.3/11.2: only the owner may create or change an owner or manager. */
function assertCanManageRole(req: Request, role: StaffRole): void {
  if ((role === 'owner' || role === 'manager') && !can(req.staff!.role, 'staff.manage_privileged')) {
    throw new ApiError('forbidden', 'Only the owner can manage owners and managers');
  }
}

export const adminStaffRouter = Router();
adminStaffRouter.use(rejectPasswordChangePending, requirePermission('staff.manage_basic'));

adminStaffRouter.get('/users', async (req, res, next) => {
  try {
    res.json({ data: await service.listStaff(req.staff!.brandId) });
  } catch (error) {
    next(error);
  }
});

adminStaffRouter.post('/users', async (req, res, next) => {
  try {
    const body = parse(createUserRequestSchema, req.body);
    assertCanManageRole(req, body.role);
    res.status(201).json({
      data: await service.createStaff({
        brandId: req.staff!.brandId,
        email: body.email,
        name: body.name,
        role: body.role,
        actorId: req.staff!.userId,
      }),
    });
  } catch (error) {
    next(error);
  }
});

adminStaffRouter.patch('/users/:id', async (req, res, next) => {
  try {
    const body = parse(updateUserRequestSchema, req.body);
    if (Object.keys(body).length === 0) {
      throw new ApiError('validation_failed', 'Invalid request', {
        _: ['Provide at least one field'],
      });
    }
    const current = await service.getStaff(req.staff!.brandId, req.params.id);
    assertCanManageRole(req, current.role);
    if (body.role) assertCanManageRole(req, body.role);

    res.json({
      data: await service.updateStaff({
        brandId: req.staff!.brandId,
        id: req.params.id!,
        patch: body,
        actorId: req.staff!.userId,
      }),
    });
  } catch (error) {
    next(error);
  }
});

adminStaffRouter.post(
  '/users/:id/reset-password',
  requirePermission('staff.reset_password'),
  async (req, res, next) => {
    try {
      res.json({
        data: {
          temporaryPassword: await service.resetStaffPassword({
            brandId: req.staff!.brandId,
            id: req.params.id!,
            actorId: req.staff!.userId,
          }),
        },
      });
    } catch (error) {
      next(error);
    }
  },
);

adminStaffRouter.post(
  '/users/:id/revoke-sessions',
  requirePermission('staff.reset_password'),
  async (req, res, next) => {
    try {
      await service.revokeStaffSessions({
        brandId: req.staff!.brandId,
        id: req.params.id!,
        actorId: req.staff!.userId,
      });
      res.json({ data: { ok: true } });
    } catch (error) {
      next(error);
    }
  },
);
