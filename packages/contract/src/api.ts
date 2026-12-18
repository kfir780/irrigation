import { z } from 'zod';
import { commandIdSchema } from './common.js';
import { MANUAL_MAX_DURATION_SEC, TAP_NAME_MAX_LENGTH } from './constants.js';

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

/** Tap name: surrounding whitespace is trimmed, then 1 to TAP_NAME_MAX_LENGTH characters. */
export const tapNameSchema = z.string().trim().min(1).max(TAP_NAME_MAX_LENGTH);

/** GET /taps item, and the 200 response of PATCH /taps/{id}. */
export const tapSchema = z.object({
  id: z.number().int().positive(),
  name: tapNameSchema,
});
export const tapListSchema = z.array(tapSchema);

/** Body of PATCH /taps/{id}: rename a tap. */
export const tapPatchSchema = z.object({
  name: tapNameSchema,
});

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

/**
 * 200 response of GET /health. The backend answers 200 whenever it serves requests; `broker`
 * and `clockSynced` are information only, since restarting the backend would fix neither.
 */
export const healthSchema = z.object({
  status: z.literal('ok'),
  broker: z.enum(['connected', 'disconnected']),
  clockSynced: z.boolean(),
});

export type TapParams = z.infer<typeof tapParamsSchema>;
export type ScheduleParams = z.infer<typeof scheduleParamsSchema>;
export type Tap = z.infer<typeof tapSchema>;
export type TapPatch = z.infer<typeof tapPatchSchema>;
export type OpenTapBody = z.infer<typeof openTapBodySchema>;
export type SystemBody = z.infer<typeof systemBodySchema>;
export type CommandAccepted = z.infer<typeof commandAcceptedSchema>;
export type Health = z.infer<typeof healthSchema>;
