import type { ScheduleId, TapId } from './common.js';

// REST API and SSE paths (DESIGN.md §5).

/** Routes as the backend registers them. `:id` is a tap id, `:sid` a schedule id. */
export const TAPS_URL = '/taps';
export const TAP_URL = `${TAPS_URL}/:id` as const;
export const TAP_OPEN_URL = `${TAP_URL}/open` as const;
export const TAP_CLOSE_URL = `${TAP_URL}/close` as const;
export const TAP_SCHEDULES_URL = `${TAP_URL}/schedules` as const;
export const TAP_SCHEDULE_URL = `${TAP_SCHEDULES_URL}/:sid` as const;
export const SCHEDULES_URL = '/schedules';
export const SYSTEM_URL = '/system';
export const EVENTS_URL = '/events';
export const HEALTH_URL = '/health';
export const HISTORY_URL = '/history';

// The same routes with real ids, for clients. Built from the routes, so the two cannot differ.

function withTap(route: string, tapId: TapId): string {
  return route.replace(':id', String(tapId));
}

export function tapPath(tapId: TapId): string {
  return withTap(TAP_URL, tapId);
}

export function tapOpenPath(tapId: TapId): string {
  return withTap(TAP_OPEN_URL, tapId);
}

export function tapClosePath(tapId: TapId): string {
  return withTap(TAP_CLOSE_URL, tapId);
}

export function tapSchedulesPath(tapId: TapId): string {
  return withTap(TAP_SCHEDULES_URL, tapId);
}

export function tapSchedulePath(tapId: TapId, scheduleId: ScheduleId): string {
  return withTap(TAP_SCHEDULE_URL, tapId).replace(':sid', String(scheduleId));
}
