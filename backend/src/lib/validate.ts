import type { z } from 'zod';
import { AppError } from './errors.js';

export function parseBody<T extends z.ZodTypeAny>(schema: T, data: unknown): z.infer<T> {
  const result = schema.safeParse(data);
  if (!result.success) {
    throw new AppError(400, 'validation_error', 'Input is invalid.', result.error.flatten());
  }
  return result.data;
}

export function parseQuery<T extends z.ZodTypeAny>(schema: T, data: unknown): z.infer<T> {
  return parseBody(schema, data);
}
