import {
  SECONDS_PER_MINUTE,
  SHORT_DROP_MAX_SEC,
  type HistoryDay,
  type HistoryItem,
  type HistoryOffline,
  type HistoryRejected,
  type HistoryRun,
  type HistorySkipped,
  type TapId,
} from '@irrigation/contract';
import type { LiveState } from '../live/live-reducer.ts';
import { strings } from '../text/strings.ts';
import { formatEnd, formatTime } from '../time/format.ts';

/** Whether the ESP32 is online now. `unknown`: we have no contact with the server ourselves. */
export type DeviceContact = 'online' | 'offline' | 'unknown';

export function deviceContact({ connection, system }: LiveState): DeviceContact {
  if (connection !== 'live' || !system) return 'unknown';
  return system.online ? 'online' : 'offline';
}

export interface ItemTexts {
  /** The tap, or what happened to the ESP32. */
  readonly title: string;
  readonly main: string;
  /** Why, one line each. */
  readonly details: readonly string[];
  /** `active`: still going on. `problem`: something did not work. */
  readonly tone: 'plain' | 'active' | 'problem';
}

/** What an item needs to know besides itself. */
export interface ItemContext {
  readonly contact: DeviceContact;
  readonly tapName: (tapId: TapId) => string;
}

const time = (at: string) => formatTime(new Date(at));
const secondsBetween = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / 1000;
const endOf = (from: string, to: string) => formatEnd(new Date(from), new Date(to));

function describeTimes({ at, closedAt, closedBy }: HistoryRun, contact: DeviceContact): string {
  const from = time(at);
  if (closedBy === null) {
    return contact === 'online' ? strings.stillOpen(from) : strings.maybeOpen(from);
  }
  if (closedAt === null) return strings.closeTimeUnknown(from);
  const seconds = secondsBetween(at, closedAt);
  if (seconds < SECONDS_PER_MINUTE) return strings.shortRun(from);
  return strings.run(from, endOf(at, closedAt), Math.round(seconds / SECONDS_PER_MINUTE));
}

function describeRun(run: HistoryRun, { contact, tapName }: ItemContext): ItemTexts {
  const { tapId, openedBy, extendedAt, closedBy } = run;
  const opened = openedBy === 'schedule' ? strings.openedBySchedule : strings.openedManually;
  const joined = strings.schedulesJoined(extendedAt.map(time), openedBy === 'schedule');
  return {
    title: tapName(tapId),
    main: describeTimes(run, contact),
    details: [
      extendedAt.length > 0 ? `${opened}, ${joined}` : opened,
      ...(closedBy ? [strings.closedBy[closedBy]] : []),
    ],
    tone: closedBy ? 'plain' : 'active',
  };
}

function describeSkipped({ tapId, at, reason }: HistorySkipped, context: ItemContext): ItemTexts {
  const why = strings.skipped[reason];
  return {
    title: context.tapName(tapId),
    main: at === null ? strings.didNotRun : strings.didNotRunAt(time(at)),
    details: at === null ? [why, strings.plannedTimeUnknown] : [why],
    tone: 'problem',
  };
}

function describeRejected(item: HistoryRejected, { tapName }: ItemContext): ItemTexts {
  return {
    title: tapName(item.tapId),
    main: strings.commandRejected(time(item.at)),
    details: [strings.requestedBy[item.requestedBy], strings.pastRejections[item.reason]],
    tone: 'problem',
  };
}

function describeOffline(item: HistoryOffline, { contact }: ItemContext): ItemTexts {
  const { at, until, untilExact } = item;
  const from = time(at);
  if (until === null) {
    return contact === 'offline'
      ? {
          title: strings.noContact,
          main: strings.outageStillOn(from),
          details: [],
          tone: 'problem',
        }
      : {
          title: strings.hadNoContact,
          main: strings.outageMaybeOver(from),
          details: [],
          tone: 'plain',
        };
  }
  const minutes = Math.round(secondsBetween(at, until) / SECONDS_PER_MINUTE);
  const end = endOf(at, until);
  return {
    title: strings.hadNoContact,
    main: untilExact ? strings.outage(from, end, minutes) : strings.outageOverBy(from, end),
    details: [],
    tone: 'plain',
  };
}

export function describeItem(item: HistoryItem, context: ItemContext): ItemTexts {
  switch (item.kind) {
    case 'run':
      return describeRun(item, context);
    case 'skipped':
      return describeSkipped(item, context);
    case 'rejected':
      return describeRejected(item, context);
    case 'offline':
      return describeOffline(item, context);
    case 'restarted':
      return {
        title: strings.restarted,
        main: strings.restartedAt(time(item.at)),
        details: [strings.restartReasons[item.reason]],
        tone: 'plain',
      };
  }
}

type ShortDrops = HistoryDay['shortDrops'];

const hourText = (hour: number) => `${String(hour % 24).padStart(2, '0')}:00`;

export function describeShortDrops({ count, byHour }: ShortDrops) {
  return {
    title: strings.shortDrops(count),
    length: strings.shortDropsLength(count, SHORT_DROP_MAX_SEC / SECONDS_PER_MINUTE),
    hours: byHour.map((one) => ({
      hour: strings.hourRange(hourText(one.hour), hourText(one.hour + 1)),
      drops: strings.drops(one.count),
    })),
  };
}
