import { z } from 'zod';
import { ERROR_CODES, STAFF_ROLES } from '../constants.js';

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

export const loginRequestSchema = z
  .object({
    email: z.email().max(320),
    password: z.string().min(1).max(200),
  })
  .strict();

export const changePasswordRequestSchema = z
  .object({
    currentPassword: z.string().min(1).max(200),
    newPassword: z.string().min(10).max(200),
  })
  .strict();

export const authSessionSchema = z.object({
  user: z.object({
    id: z.uuid(),
    email: z.string(),
    name: z.string(),
    role: z.enum(STAFF_ROLES),
    mustChangePassword: z.boolean(),
  }),
  brand: z.object({ id: z.uuid(), name: z.string() }),
  branches: z.array(z.object({ id: z.uuid(), name: z.string() })),
});

export const authSessionResponseSchema = z.object({ data: authSessionSchema });

export const okResponseSchema = z.object({ data: z.object({ ok: z.literal(true) }) });

export type HealthResponse = z.infer<typeof healthResponseSchema>;
export type ErrorResponse = z.infer<typeof errorResponseSchema>;
export type LoginRequest = z.infer<typeof loginRequestSchema>;
export type ChangePasswordRequest = z.infer<typeof changePasswordRequestSchema>;
export type AuthSession = z.infer<typeof authSessionSchema>;
