import { z } from 'zod';
import { commandIdSchema, tapIdSchema, utcDateTimeSchema } from './common.js';
import { rejectionReasonSchema } from './mqtt.js';

// SSE, GET /events (DESIGN.md §5)

export const SSE_EVENTS = {
  state: 'state',
  commandRejected: 'command-rejected',
  ping: 'ping',
} as const;

export const tapSourceSchema = z.enum(['schedule', 'manual']);

export const sseTapStateSchema = z.object({
  tapId: tapIdSchema,
  name: z.string().min(1),
  open: z.boolean(),
  source: tapSourceSchema.optional(),
  /** Computed by the backend from the ESP32's remainingSec. */
  endsAt: utcDateTimeSchema.optional(),
});

/** `event: state`: full state, sent first on connect and on every change. */
export const sseStateSchema = z.object({
  online: z.boolean(),
  active: z.boolean(),
  /** False: the backend waits for the right time. Schedules do not run and cannot be changed. */
  clockSynced: z.boolean(),
  taps: z.array(sseTapStateSchema),
});

/** `event: command-rejected` */
export const sseCommandRejectedSchema = z.object({
  commandId: commandIdSchema,
  tapId: tapIdSchema.optional(),
  reason: rejectionReasonSchema,
});

/**
 * `event: ping`: shows that the connection still works. A real event, not a comment, because
 * browsers hide comments from the page. It has data because they also drop events without it.
 */
export const ssePingSchema = z.object({});

export type TapSource = z.infer<typeof tapSourceSchema>;
export type SseTapState = z.infer<typeof sseTapStateSchema>;
export type SseState = z.infer<typeof sseStateSchema>;
export type SseCommandRejected = z.infer<typeof sseCommandRejectedSchema>;
export type SsePing = z.infer<typeof ssePingSchema>;
