/**
 * Shared Zod validation schemas.
 *
 * Used by clients for early validation and by services (including the
 * Python AI engine via generated JSON Schema, later) for cross-boundary
 * contract checking. Request-level validation inside the NestJS API uses
 * class-validator DTOs; these schemas cover portable shapes.
 */
import { z } from 'zod';

/** ISO 3166-1 alpha-2 country code. */
export const iso2Schema = z
  .string()
  .length(2)
  .regex(/^[A-Z]{2}$/, 'must be an uppercase ISO 3166-1 alpha-2 code');

/** Cursor pagination parameters for high-volume feeds. */
export const cursorPaginationSchema = z.object({
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
export type CursorPaginationInput = z.infer<typeof cursorPaginationSchema>;

/** Username rules: 3–24 chars, letters/digits/underscore, starts with a letter. */
export const usernameSchema = z
  .string()
  .min(3)
  .max(24)
  .regex(/^[a-zA-Z][a-zA-Z0-9_]*$/, 'letters, digits and underscores only; must start with a letter');

export const emailSchema = z.string().email().max(254);
