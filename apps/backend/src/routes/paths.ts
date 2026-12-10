/** Base paths of the REST API (DESIGN.md §5). */
export const TAPS_URL = '/taps';
export const SCHEDULES_URL = '/schedules';
export const TAP_SCHEDULES_URL = `${TAPS_URL}/:id/schedules` as const;
