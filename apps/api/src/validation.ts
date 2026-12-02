import type { z } from 'zod';
import { ApiError } from './middleware/error.js';

/** Parses with a shared zod schema and turns failures into the 400 error envelope. */
export function parse<T extends z.ZodType>(schema: T, input: unknown): z.infer<T> {
  const result = schema.safeParse(input);
  if (result.success) return result.data;

  const fields: Record<string, string[]> = {};
  for (const issue of result.error.issues) {
    const key = issue.path.join('.') || '_';
    (fields[key] ??= []).push(issue.message);
  }
  throw new ApiError('validation_failed', 'Invalid request', fields);
}
