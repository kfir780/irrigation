import type { ScheduleResponse, TapId } from '@irrigation/contract';

export interface NextRun {
  readonly at: Date;
  readonly durationSec: number;
}

/** The tap's next run. Leaves out a start that has just passed and was not reloaded yet. */
export function findNextRun(
  schedules: readonly ScheduleResponse[],
  tapId: TapId,
  now: Date,
): NextRun | undefined {
  return schedules
    .filter((schedule) => schedule.tapId === tapId)
    .flatMap(({ nextRunAt, durationSec }) =>
      nextRunAt === null ? [] : [{ at: new Date(nextRunAt), durationSec }],
    )
    .filter(({ at }) => at > now)
    .sort((a, b) => a.at.getTime() - b.at.getTime())[0];
}
