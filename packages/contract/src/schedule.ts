import { z } from 'zod';
import { scheduleIdSchema, tapIdSchema, utcDateTimeSchema } from './common.js';
import {
  DAYS,
  SCHEDULE_MAX_DURATION_SEC,
  SCHEDULE_MIN_DURATION_SEC,
  SECONDS_PER_MINUTE,
  START_TIME_PATTERN,
} from './constants.js';

export const daySchema = z.enum(DAYS);

export const daysSchema = z
  .array(daySchema)
  .min(1, 'at least one day is required')
  .refine((days) => new Set(days).size === days.length, 'days must not repeat');

/** Local wall-clock time in Asia/Jerusalem, `HH:mm` from 00:00 to 23:59. */
export const startTimeSchema = z
  .string()
  .regex(START_TIME_PATTERN, 'must be HH:mm between 00:00 and 23:59');

/** Whole minutes, from 1 minute to SCHEDULE_MAX_DURATION_SEC. */
export const scheduleDurationSecSchema = z
  .number()
  .int()
  .min(SCHEDULE_MIN_DURATION_SEC)
  .max(SCHEDULE_MAX_DURATION_SEC)
  .multipleOf(SECONDS_PER_MINUTE, 'must be a whole number of minutes');

/** Body of POST and PUT /taps/{id}/schedules[/{sid}]. */
export const scheduleInputSchema = z.object({
  days: daysSchema,
  startTime: startTimeSchema,
  durationSec: scheduleDurationSecSchema,
  enabled: z.boolean(),
});

/** Body of PATCH /taps/{id}/schedules/{sid}. */
export const schedulePatchSchema = z.object({
  enabled: z.boolean(),
});

export const scheduleSchema = scheduleInputSchema.extend({
  id: scheduleIdSchema,
  tapId: tapIdSchema,
  createdAt: utcDateTimeSchema,
  updatedAt: utcDateTimeSchema,
});

/** A schedule as the API returns it. */
export const scheduleResponseSchema = scheduleSchema.extend({
  /** When it starts next. Null if it is disabled, or while the clock is not synced. */
  nextRunAt: utcDateTimeSchema.nullable(),
});

export const scheduleListSchema = z.array(scheduleResponseSchema);

export type ScheduleInput = z.infer<typeof scheduleInputSchema>;
export type SchedulePatch = z.infer<typeof schedulePatchSchema>;
export type Schedule = z.infer<typeof scheduleSchema>;
export type ScheduleResponse = z.infer<typeof scheduleResponseSchema>;
