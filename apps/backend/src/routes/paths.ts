/** Base paths of the REST API (DESIGN.md §5). */
export const TAPS_URL = '/taps';
export const SYSTEM_URL = '/system';
export const EVENTS_URL = '/events';
export const SCHEDULES_URL = '/schedules';
export const TAP_SCHEDULES_URL = `${TAPS_URL}/:id/schedules` as const;
