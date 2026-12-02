import { createDeviceSessionRequestSchema } from '@brewmez/shared';
import { Router } from 'express';
import { authenticateDevice } from '../../middleware/auth-device.js';
import { ApiError } from '../../middleware/error.js';
import { parse } from '../../validation.js';
import * as service from './service.js';
import { DEVICE_COOKIE, deviceCookieOptions } from './session.js';

export const customerRouter = Router();

customerRouter.post('/session', async (req, res, next) => {
  try {
    const body = parse(createDeviceSessionRequestSchema, req.body);
    const cookie: unknown = req.cookies?.[DEVICE_COOKIE];

    const result = await service.createSession({
      qrToken: body.qrToken,
      clientDeviceId: body.clientDeviceId,
      ip: req.ip ?? 'unknown',
      userAgent: req.header('user-agent'),
      cookieToken: typeof cookie === 'string' ? cookie : undefined,
    });

    if (result.kind === 'rate_limited') {
      res.setHeader('Retry-After', String(result.retryAfterSeconds));
      throw new ApiError('rate_limited', 'Please wait a moment and try again');
    }

    if (result.token) res.cookie(DEVICE_COOKIE, result.token, deviceCookieOptions());
    res.json({ data: result.data });
  } catch (error) {
    next(error);
  }
});

customerRouter.get('/menu', authenticateDevice, async (req, res, next) => {
  try {
    const result = await service.getMenu(req.device!, req.header('if-none-match'));
    res.setHeader('ETag', result.etag);
    res.setHeader('Cache-Control', 'no-cache');
    if (result.notModified) {
      res.status(304).end();
      return;
    }
    res.json({ data: result.data });
  } catch (error) {
    next(error);
  }
});
