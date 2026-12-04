import { Router } from 'express';
import { z } from 'zod';
import {
  currentBranchId,
  rejectPasswordChangePending,
  requirePermission,
} from '../../middleware/auth.js';
import { parse } from '../../validation.js';
import { getTodayReport } from '../orders/service.js';

const dateQuerySchema = z
  .object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() })
  .strict();

/** A1 (16.6): the Today report for the current business date, or a looked-up one. */
export const adminReportsRouter = Router();
adminReportsRouter.use(rejectPasswordChangePending, requirePermission('reports.today'));

adminReportsRouter.get('/reports/today', async (req, res, next) => {
  try {
    const { date } = parse(dateQuerySchema, req.query);
    res.json({ data: await getTodayReport(req.staff!, currentBranchId(req), date) });
  } catch (error) {
    next(error);
  }
});
