import {
  SECONDS_PER_MINUTE,
  type HistoryItem,
  type HistoryRejected,
  type HistoryRun,
  type HistorySkipped,
} from '@irrigation/contract';
import { strings } from '../text/strings.ts';
import { daysBetween, formatTime } from '../time/format.ts';

/** What the history says about taps. */
export type TapItem = HistoryRun | HistorySkipped | HistoryRejected;

export function isTapItem(item: HistoryItem): item is TapItem {
  return item.kind === 'run' || item.kind === 'skipped' || item.kind === 'rejected';
}

export interface ItemTexts {
  /** What happened. */
  readonly main: string;
  /** Why, one line each. */
  readonly details: readonly string[];
}

const time = (at: string) => formatTime(new Date(at));

/** `current`: the ESP32 is online and we hear about it, so a tap that closed would be known. */
function describeTimes({ at, closedAt, closedBy }: HistoryRun, current: boolean): string {
  const from = time(at);
  if (closedBy === null) return current ? strings.stillOpen(from) : strings.maybeOpen(from);
  if (closedAt === null) return strings.closeTimeUnknown(from);
  const [start, end] = [new Date(at), new Date(closedAt)];
  const seconds = (end.getTime() - start.getTime()) / 1000;
  if (seconds < SECONDS_PER_MINUTE) return strings.shortRun(from);
  const minutes = Math.round(seconds / SECONDS_PER_MINUTE);
  return strings.run(from, time(closedAt), minutes, daysBetween(start, end) === 1);
}

function describeRun(run: HistoryRun, current: boolean): ItemTexts {
  const { openedBy, extendedAt, closedBy } = run;
  const opened = openedBy === 'schedule' ? strings.openedBySchedule : strings.openedManually;
  const joined = strings.schedulesJoined(extendedAt.map(time), openedBy === 'schedule');
  return {
    main: describeTimes(run, current),
    details: [
      extendedAt.length > 0 ? `${opened}, ${joined}` : opened,
      ...(closedBy ? [strings.closedBy[closedBy]] : []),
    ],
  };
}

function describeSkipped({ at, reason }: HistorySkipped): ItemTexts {
  const why = strings.skipped[reason];
  return at === null
    ? { main: strings.didNotRun, details: [why, strings.plannedTimeUnknown] }
    : { main: strings.didNotRunAt(time(at)), details: [why] };
}

function describeRejected({ at, requestedBy, reason }: HistoryRejected): ItemTexts {
  return {
    main: strings.commandRejected(time(at)),
    details: [strings.requestedBy[requestedBy], strings.pastRejections[reason]],
  };
}

export function describeItem(item: TapItem, current: boolean): ItemTexts {
  switch (item.kind) {
    case 'run':
      return describeRun(item, current);
    case 'skipped':
      return describeSkipped(item);
    case 'rejected':
      return describeRejected(item);
  }
}
