import { z } from 'zod';
import { scheduleIdSchema } from './common.js';
import { daysSchema, scheduleDurationSecSchema, startTimeSchema } from './schedule.js';

export const errorCodeSchema = z.enum([
  /** 400: body, params or query failed validation. */
  'VALIDATION_ERROR',
  /** 404: the tap in the path does not exist. */
  'UNKNOWN_TAP',
  /** 404: no such route. */
  'NOT_FOUND',
  /** 404: the schedule does not exist or belongs to another tap. */
  'SCHEDULE_NOT_FOUND',
  /** 409: the schedule overlaps another schedule of the same tap. */
  'SCHEDULE_OVERLAP',
  /** 409: the system is inactive. */
  'SYSTEM_INACTIVE',
  /** 409: manual open while the tap runs from a schedule. */
  'TAP_RUNNING_FROM_SCHEDULE',
  /** 409: the ESP32 is offline, so the command would not be received. */
  'DEVICE_OFFLINE',
  /** 409: the tap is open, but its time left is not known yet. Try again in a moment. */
  'TAP_STATE_UNKNOWN',
  /** 409: schedules cannot be changed until the backend's clock is synced. */
  'CLOCK_NOT_SYNCED',
  /** 500: unexpected server error. */
  'INTERNAL_ERROR',
]);

/** Error codes as constants: `ERROR_CODES.DEVICE_OFFLINE`. */
export const ERROR_CODES = errorCodeSchema.enum;
export type ErrorCode = z.infer<typeof errorCodeSchema>;

/** The one response shape for every API error. */
export const errorResponseSchema = z.object({
  error: errorCodeSchema,
  message: z.string().min(1),
  details: z.record(z.string(), z.unknown()).optional(),
});

export const scheduleOverlapErrorSchema = errorResponseSchema.extend({
  error: z.literal(ERROR_CODES.SCHEDULE_OVERLAP),
  details: z.object({
    conflictsWith: z.object({
      id: scheduleIdSchema,
      days: daysSchema,
      startTime: startTimeSchema,
      durationSec: scheduleDurationSecSchema,
    }),
  }),
});

export type ErrorResponse = z.infer<typeof errorResponseSchema>;
export type ScheduleOverlapError = z.infer<typeof scheduleOverlapErrorSchema>;
