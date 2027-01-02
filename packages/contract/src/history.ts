import { z } from 'zod';
import { tapIdSchema, utcDateTimeSchema } from './common.js';
import { rejectionReasonSchema, resetReasonSchema } from './mqtt.js';
import { tapSourceSchema } from './sse.js';

// GET /history (DESIGN.md §5, History)

/** A day at home (Asia/Jerusalem), YYYY-MM-DD. */
export const localDateSchema = z.iso.date();

export const historyQuerySchema = z.object({
  /** Only days before this one. Without it, up to and including today. */
  before: localDateSchema.optional(),
});

/** Why a scheduled run did not happen. */
export const skipReasonSchema = z.enum([
  /** The system was inactive. */
  'INACTIVE',
  /** The backend was running, but could not get the tap opened. */
  'OFFLINE',
  /** The backend was not running, or was waiting for its clock. */
  'NOT_RUNNING',
  /** The ESP32 restarted before it confirmed the open. */
  'RESTARTED',
]);
export const SKIP_REASONS = skipReasonSchema.enum;

/** Why a tap closed: `boot` is a restart of the ESP32, `system` the system being turned off. */
export const closeSourceSchema = z.enum(['manual', 'timeout', 'system', 'boot']);

/** The id of the event the item starts with. */
const eventIdSchema = z.number().int().positive();

/** A tap was open. */
export const historyRunSchema = z.object({
  kind: z.literal('run'),
  id: eventIdSchema,
  at: utcDateTimeSchema,
  tapId: tapIdSchema,
  openedBy: tapSourceSchema,
  /**
   * When schedules started while the tap was already open. From then on it ran from that
   * schedule, but not always longer: it may have been open long enough already.
   */
  extendedAt: z.array(utcDateTimeSchema),
  /** Null while it is open, or if the time is not known because the clock was wrong. */
  closedAt: utcDateTimeSchema.nullable(),
  /** Null while it is open. */
  closedBy: closeSourceSchema.nullable(),
});

export const historySkippedSchema = z.object({
  kind: z.literal('skipped'),
  id: eventIdSchema,
  /** When it should have started. Null if only the day is known (events from before 2027). */
  at: utcDateTimeSchema.nullable(),
  tapId: tapIdSchema,
  reason: skipReasonSchema,
});

/** The ESP32 refused to open or close the tap. */
export const historyRejectedSchema = z.object({
  kind: z.literal('rejected'),
  id: eventIdSchema,
  at: utcDateTimeSchema,
  tapId: tapIdSchema,
  requestedBy: tapSourceSchema,
  reason: rejectionReasonSchema,
});

/** No contact with the ESP32 for SHORT_DROP_MAX_SEC or longer, or still no contact. */
export const historyOfflineSchema = z.object({
  kind: z.literal('offline'),
  id: eventIdSchema,
  at: utcDateTimeSchema,
  /** Null while it is offline. */
  until: utcDateTimeSchema.nullable(),
  /** False: it came back at `until` or earlier, while the backend was not watching. */
  untilExact: z.boolean(),
});

export const historyRestartedSchema = z.object({
  kind: z.literal('restarted'),
  id: eventIdSchema,
  at: utcDateTimeSchema,
  reason: resetReasonSchema,
});

export const historyItemSchema = z.discriminatedUnion('kind', [
  historyRunSchema,
  historySkippedSchema,
  historyRejectedSchema,
  historyOfflineSchema,
  historyRestartedSchema,
]);

/** Drops shorter than SHORT_DROP_MAX_SEC, only counted: there can be hundreds in a day. */
export const shortDropsSchema = z.object({
  count: z.number().int().nonnegative(),
  /** Only hours with drops, in order. Local hours, 0 to 23. */
  byHour: z.array(
    z.object({
      hour: z.number().int().min(0).max(23),
      count: z.number().int().positive(),
    }),
  ),
});

export const historyDaySchema = z.object({
  date: localDateSchema,
  /** Newest first; items without a time last. */
  items: z.array(historyItemSchema),
  shortDrops: shortDropsSchema,
});

export const historySchema = z.object({
  /** Newest first, only days on which something happened. */
  days: z.array(historyDaySchema),
  /** The `before` of the next request. Null if there is nothing older. */
  nextBefore: localDateSchema.nullable(),
});

export type HistoryQuery = z.infer<typeof historyQuerySchema>;
export type SkipReason = z.infer<typeof skipReasonSchema>;
export type CloseSource = z.infer<typeof closeSourceSchema>;
export type HistoryRun = z.infer<typeof historyRunSchema>;
export type HistorySkipped = z.infer<typeof historySkippedSchema>;
export type HistoryRejected = z.infer<typeof historyRejectedSchema>;
export type HistoryOffline = z.infer<typeof historyOfflineSchema>;
export type HistoryRestarted = z.infer<typeof historyRestartedSchema>;
export type HistoryItem = z.infer<typeof historyItemSchema>;
export type HistoryDay = z.infer<typeof historyDaySchema>;
export type History = z.infer<typeof historySchema>;
