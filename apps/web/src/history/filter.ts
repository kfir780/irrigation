import type { HistoryDay, TapId } from '@irrigation/contract';

/**
 * The days on which this tap has something, without the other taps. What happened to the ESP32
 * stays, since it often explains why the tap did not run. Short drops rarely do, so they go.
 */
export function onlyTap(days: readonly HistoryDay[], tapId: TapId): HistoryDay[] {
  return days
    .map(({ date, items }) => ({
      date,
      items: items.filter((item) => !('tapId' in item) || item.tapId === tapId),
      shortDrops: { count: 0, byHour: [] },
    }))
    .filter(({ items }) => items.some((item) => 'tapId' in item));
}
