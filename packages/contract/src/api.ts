import { z } from 'zod';
import { commandIdSchema } from './common.js';
import { MANUAL_MAX_DURATION_SEC } from './constants.js';

// REST API (DESIGN.md §5). Schedule bodies and responses live in schedule.ts.

/**
 * Path params arrive as strings. Accept only plain positive integers ("3", "12"):
 * no sign, leading zero, whitespace, decimal, exponent or hex/binary prefix,
 * which Number() would otherwise accept. The pipe rejects values beyond
 * Number.MAX_SAFE_INTEGER.
 */
const pathIdSchema = z
  .string()
  .regex(/^[1-9]\d*$/, 'must be a positive integer without sign or leading zeros')
  .transform(Number)
  .pipe(z.number().int().positive());

export const tapParamsSchema = z.object({ id: pathIdSchema });
export const scheduleParamsSchema = z.object({ id: pathIdSchema, sid: pathIdSchema });

/** GET /taps item */
export const tapSchema = z.object({
  id: z.number().int().positive(),
  name: z.string().min(1),
});
export const tapListSchema = z.array(tapSchema);

/** Body of POST /taps/{id}/open: any whole number of seconds up to the manual max. */
export const openTapBodySchema = z.object({
  durationSec: z.number().int().min(1).max(MANUAL_MAX_DURATION_SEC),
});

/** Body of PUT /system */
export const systemBodySchema = z.object({
  active: z.boolean(),
});

/** 202 response of every command (open, close, PUT /system). */
export const commandAcceptedSchema = z.object({
  commandId: commandIdSchema,
});

export type TapParams = z.infer<typeof tapParamsSchema>;
export type ScheduleParams = z.infer<typeof scheduleParamsSchema>;
export type Tap = z.infer<typeof tapSchema>;
export type OpenTapBody = z.infer<typeof openTapBodySchema>;
export type SystemBody = z.infer<typeof systemBodySchema>;
export type CommandAccepted = z.infer<typeof commandAcceptedSchema>;
