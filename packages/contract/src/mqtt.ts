import { z } from 'zod';
import { commandIdSchema, tapIdSchema } from './common.js';
import { COMMAND_MAX_DURATION_SEC } from './constants.js';

// Pi → ESP32 (DESIGN.md §4)

/** Sets the tap's remaining time to durationSec (replace). Every open has a duration. */
export const openCommandSchema = z.object({
  commandId: commandIdSchema,
  action: z.literal('open'),
  tapId: tapIdSchema,
  durationSec: z.number().int().min(1).max(COMMAND_MAX_DURATION_SEC),
});

export const closeCommandSchema = z.object({
  commandId: commandIdSchema,
  action: z.literal('close'),
  tapId: tapIdSchema,
});

/** `irrigation/cmd/tap`: one topic for both, so they arrive in the order they were sent. */
export const tapCommandSchema = z.discriminatedUnion('action', [
  openCommandSchema,
  closeCommandSchema,
]);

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

/** Random, made once per boot: 8 hex digits, like a 32-bit esp_random(). */
export const bootIdSchema = z.string().regex(/^[0-9a-f]{8}$/, 'must be 8 hex digits');

/** Why the ESP32 last booted, from esp_reset_reason() (DESIGN.md §4). */
export const resetReasonSchema = z.enum(['POWER_ON', 'WATCHDOG', 'BROWNOUT', 'SOFTWARE', 'OTHER']);

/**
 * `irrigation/state`: full state, always every tap. It includes the boot, because the order
 * of messages on different topics is not guaranteed.
 */
export const deviceStateSchema = z.object({
  bootId: bootIdSchema,
  /** Whole seconds since that boot. */
  uptimeSec: z.number().int().nonnegative(),
  resetReason: resetReasonSchema,
  active: z.boolean(),
  taps: z
    .array(deviceTapStateSchema)
    .refine(
      (taps) => new Set(taps.map((tap) => tap.tapId)).size === taps.length,
      'each tap must appear once',
    ),
});

/**
 * `irrigation/status`: `{ online: true }` on connect, `{ online: false }` as Last Will.
 * Unknown fields (e.g. a future firmwareVersion) are accepted and stripped.
 */
export const deviceStatusSchema = z.object({
  online: z.boolean(),
});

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
export type TapCommand = z.infer<typeof tapCommandSchema>;
export type ActiveCommand = z.infer<typeof activeCommandSchema>;
export type ReportCommand = z.infer<typeof reportCommandSchema>;
export type DeviceTapState = z.infer<typeof deviceTapStateSchema>;
export type DeviceState = z.infer<typeof deviceStateSchema>;
export type BootId = z.infer<typeof bootIdSchema>;
export type ResetReason = z.infer<typeof resetReasonSchema>;
export type DeviceStatus = z.infer<typeof deviceStatusSchema>;
export type RejectionReason = z.infer<typeof rejectionReasonSchema>;
export type CommandRejection = z.infer<typeof commandRejectionSchema>;
