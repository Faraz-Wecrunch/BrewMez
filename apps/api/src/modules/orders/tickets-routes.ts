import { STATIONS } from '@brewmez/shared';
import { Router } from 'express';
import { z } from 'zod';
import {
  currentBranchId,
  rejectPasswordChangePending,
  requireAnyPermission,
} from '../../middleware/auth.js';
import { ApiError } from '../../middleware/error.js';
import { parse } from '../../validation.js';
import * as service from './service.js';

/**
 * Station screens (7.4, 8.2, S3). Bar and kitchen hold ticket.preparing_ready, floor holds
 * ticket.serve, so the router accepts either and the service decides the exact move.
 * Mounted before staffOrdersRouter: that router's floor-only guard would reject bar and kitchen.
 */
export const ticketsRouter = Router();
ticketsRouter.use(
  rejectPasswordChangePending,
  requireAnyPermission('ticket.preparing_ready', 'ticket.serve'),
);

const stationQuerySchema = z.object({ station: z.enum(STATIONS).optional() }).strict();

function ticketId(value: string): string {
  const parsed = z.uuid().safeParse(value);
  if (!parsed.success) throw new ApiError('not_found', 'Ticket not found');
  return parsed.data;
}

ticketsRouter.get('/tickets', async (req, res, next) => {
  try {
    const query = parse(stationQuerySchema, req.query);
    res.json({
      data: await service.listStationTickets(req.staff!, currentBranchId(req), query.station),
    });
  } catch (error) {
    next(error);
  }
});

ticketsRouter.post('/tickets/:id/status', async (req, res, next) => {
  try {
    res.json({
      data: await service.setTicketStatus(
        req.staff!,
        currentBranchId(req),
        ticketId(req.params.id),
        req.body,
      ),
    });
  } catch (error) {
    next(error);
  }
});
