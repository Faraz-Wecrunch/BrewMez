import { z } from 'zod';
import { ERROR_CODES } from '../constants.js';

export const healthResponseSchema = z.object({
  data: z.object({ status: z.literal('ok') }),
});

export const errorResponseSchema = z.object({
  error: z.object({
    code: z.enum(ERROR_CODES),
    message: z.string(),
    fields: z.record(z.string(), z.array(z.string())).optional(),
  }),
});

export type HealthResponse = z.infer<typeof healthResponseSchema>;
export type ErrorResponse = z.infer<typeof errorResponseSchema>;
