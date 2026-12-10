import { z } from 'zod';
import { commandIdSchema, tapIdSchema } from './common.js';
import { COMMAND_MAX_DURATION_SEC } from './constants.js';

// Pi → ESP32 (DESIGN.md §4)

/** `irrigation/cmd/open`: sets the tap's remaining time to durationSec (replace). */
export const openCommandSchema = z.object({
  commandId: commandIdSchema,
  tapId: tapIdSchema,
  durationSec: z.number().int().min(1).max(COMMAND_MAX_DURATION_SEC),
});

/** `irrigation/cmd/close` */
export const closeCommandSchema = z.object({
  commandId: commandIdSchema,
  tapId: tapIdSchema,
});

/** `irrigation/cmd/active` (retained: the desired mode). */
export const activeCommandSchema = z.object({
  commandId: commandIdSchema,
  active: z.boolean(),
});

/** `irrigation/cmd/report`: asks the ESP32 to publish its state now. */
export const reportCommandSchema = z.object({
  commandId: commandIdSchema,
});

// ESP32 → Pi

export const deviceTapStateSchema = z.object({
  tapId: tapIdSchema,
  open: z.boolean(),
  remainingSec: z.number().int().nonnegative().optional(),
});

/** `irrigation/state`: full state, always every tap. */
export const deviceStateSchema = z.object({
  active: z.boolean(),
  taps: z
    .array(deviceTapStateSchema)
    .refine(
      (taps) => new Set(taps.map((tap) => tap.tapId)).size === taps.length,
      'each tap must appear once',
    ),
});

/** Why the ESP32 last booted, from esp_reset_reason() (DESIGN.md §4). */
export const resetReasonSchema = z.enum(['POWER_ON', 'WATCHDOG', 'BROWNOUT', 'SOFTWARE', 'OTHER']);

/**
 * `irrigation/status`: online on connect and in reply to `cmd/report`, always before the
 * state; `{ online: false }` as Last Will.
 * Unknown fields (e.g. a future firmwareVersion) are accepted and stripped.
 */
export const deviceStatusSchema = z.discriminatedUnion('online', [
  z.object({
    online: z.literal(true),
    resetReason: resetReasonSchema,
    /** Whole seconds since the last boot. */
    uptimeSec: z.number().int().nonnegative(),
  }),
  z.object({ online: z.literal(false) }),
]);

export const rejectionReasonSchema = z.enum([
  'SYSTEM_INACTIVE',
  'DURATION_TOO_LONG',
  'UNKNOWN_TAP',
]);
export const REJECTION_REASONS = rejectionReasonSchema.enum;

/** `irrigation/event/rejected` */
export const commandRejectionSchema = z.object({
  commandId: commandIdSchema,
  reason: rejectionReasonSchema,
});

export type OpenCommand = z.infer<typeof openCommandSchema>;
export type CloseCommand = z.infer<typeof closeCommandSchema>;
export type ActiveCommand = z.infer<typeof activeCommandSchema>;
export type ReportCommand = z.infer<typeof reportCommandSchema>;
export type DeviceTapState = z.infer<typeof deviceTapStateSchema>;
export type DeviceState = z.infer<typeof deviceStateSchema>;
export type ResetReason = z.infer<typeof resetReasonSchema>;
export type DeviceStatus = z.infer<typeof deviceStatusSchema>;
export type RejectionReason = z.infer<typeof rejectionReasonSchema>;
export type CommandRejection = z.infer<typeof commandRejectionSchema>;
