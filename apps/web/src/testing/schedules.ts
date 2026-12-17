import type { ScheduleResponse } from '@irrigation/contract';

/** Every Sunday and Wednesday at 06:00 for 20 minutes, for tap 1. The next one is Sun Dec 20. */
export function schedule(changes: Partial<ScheduleResponse> = {}): ScheduleResponse {
  return {
    id: 1,
    tapId: 1,
    days: ['SUN', 'WED'],
    startTime: '06:00',
    durationSec: 20 * 60,
    enabled: true,
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
    nextRunAt: '2026-12-20T04:00:00.000Z',
    ...changes,
  };
}
