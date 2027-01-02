import {
  DEVICE_SILENCE_TIMEOUT_SEC,
  HISTORY_PAGE_DAYS,
  SCHEDULE_TIMEZONE,
  type History,
  type HistoryDay,
  type HistoryItem,
} from '@irrigation/contract';
import { DateTime } from 'luxon';
import type { Clock } from '../clock.js';
import type { Event, EventRepository } from '../repositories/events.js';
import type { TapRepository } from '../repositories/taps.js';
import { LOOK_BACK_DAYS } from '../scheduler/scheduler.js';
import { buildItems, toSkipped, type HistoryItems } from './history-items.js';

/** A skipped run is logged at most this many days after its own day. */
const SKIPPED_LATE_DAYS = LOOK_BACK_DAYS + 1;

/** Days from `from` up to, but not including, `to` (YYYY-MM-DD, local). */
interface Period {
  readonly from: string;
  readonly to: string;
}

function local(at: string): DateTime {
  return DateTime.fromISO(at, { zone: SCHEDULE_TIMEZONE });
}

function dayOf(at: string): string {
  return local(at).toFormat('yyyy-MM-dd');
}

function plusDays(date: string, days: number): string {
  return local(date).plus({ days }).toFormat('yyyy-MM-dd');
}

/** The moment at which this local day starts. */
function startOf(date: string): Date {
  return local(date).startOf('day').toJSDate();
}

/** A skipped run belongs to the day it was planned for, not the day it was logged. */
function skippedDay({ occurrenceDate, at }: Event): string {
  return occurrenceDate ?? dayOf(at);
}

/** Newest first, by time; the id only decides between equal times. Without a time: last. */
function newestFirst(a: HistoryItem, b: HistoryItem): number {
  const [timeA, timeB] = [a.at ?? '', b.at ?? ''];
  if (timeA !== timeB) return timeA < timeB ? 1 : -1;
  return b.id - a.id;
}

function countByHour(drops: readonly string[]): HistoryDay['shortDrops'] {
  const counts = new Map<number, number>();
  for (const at of drops) {
    const { hour } = local(at);
    counts.set(hour, (counts.get(hour) ?? 0) + 1);
  }
  return {
    count: drops.length,
    byHour: [...counts].sort(([a], [b]) => a - b).map(([hour, count]) => ({ hour, count })),
  };
}

/** The history screen's data (DESIGN.md §5, History). */
export class HistoryService {
  constructor(
    private readonly taps: TapRepository,
    private readonly events: EventRepository,
    private readonly clock: Clock,
  ) {}

  /** The first event of the runs that were open when this event was saved, or this event. */
  private firstOfOpenRuns(id: number): number {
    const starts = this.taps.list().flatMap(({ id: tapId }) => {
      const closed = this.events.findPrevious(tapId, ['closed'], id);
      const opened = this.events.findNext(tapId, 'opened', closed?.id ?? 0);
      return opened ? [opened.id] : [];
    });
    return Math.min(id, ...starts);
  }

  /** The last event that ends a run or an offline period from before, or this event. */
  private lastOfOpenPeriods(id: number): number {
    const endOf = (tapId: number | null, start: Event['type'], end: Event['type']): number => {
      const latest = this.events.findPrevious(tapId, [start, end], id + 1);
      return (latest?.type === start && this.events.findNext(tapId, end, id)?.id) || id;
    };
    return Math.max(
      endOf(null, 'offline', 'online'),
      ...this.taps.list().map((tap) => endOf(tap.id, 'opened', 'closed')),
    );
  }

  /**
   * The items of the events in this period. Events are not saved in the order of their times, and
   * a run or an offline period can end after the period. So this reads every event from the
   * first one saved to the last, and then on to the ends that are missing.
   */
  private itemsOf({ from, to }: Period): HistoryItems {
    // A restart just before midnight can explain a drop just after it.
    const start = new Date(startOf(from).getTime() - DEVICE_SILENCE_TIMEOUT_SEC * 1000);
    const ids = this.events.findIdRange(start, startOf(to));
    if (!ids) return { items: [], shortDrops: [] };
    const first = this.firstOfOpenRuns(ids.first);
    const last = this.lastOfOpenPeriods(ids.last);
    return buildItems(this.events.listByIds(first, last));
  }

  private skippedIn({ from, to }: Period): { readonly day: string; readonly item: HistoryItem }[] {
    return this.events
      .listSkipped(startOf(from), startOf(plusDays(to, SKIPPED_LATE_DAYS)))
      .flatMap((event) => {
        const day = skippedDay(event);
        if (event.tapId === null || day < from || day >= to) return [];
        return [{ day, item: toSkipped(event, event.tapId) }];
      });
  }

  private daysOf(period: Period): HistoryDay[] {
    const { items, shortDrops } = this.itemsOf(period);
    const days = new Map<string, { items: HistoryItem[]; drops: string[] }>();
    const dayFor = (date: string) => {
      const day = days.get(date) ?? { items: [], drops: [] };
      if (date >= period.from && date < period.to) days.set(date, day);
      return day;
    };
    for (const item of items) if (item.at !== null) dayFor(dayOf(item.at)).items.push(item);
    for (const { day, item } of this.skippedIn(period)) dayFor(day).items.push(item);
    for (const at of shortDrops) dayFor(dayOf(at)).drops.push(at);

    return [...days]
      .sort(([a], [b]) => (a < b ? 1 : -1))
      .map(([date, { items, drops }]) => ({
        date,
        items: items.sort(newestFirst),
        shortDrops: countByHour(drops),
      }));
  }

  /** The latest day before this one that can have something to show. */
  private latestDayBefore(date: string): string | undefined {
    const start = startOf(date);
    const late = this.events
      .listSkipped(start, startOf(plusDays(date, SKIPPED_LATE_DAYS)))
      .map(skippedDay);
    const last = this.events.findLastStartBefore(start);
    return [...late, ...(last ? [dayOf(last.at)] : [])]
      .filter((day) => day < date)
      .sort()
      .at(-1);
  }

  /** The last days before this one (by default up to today), skipping weeks without anything. */
  list(before?: string): History {
    let to = before ?? plusDays(dayOf(this.clock.now().toISOString()), 1);
    for (;;) {
      const from = plusDays(to, -HISTORY_PAGE_DAYS);
      const days = this.daysOf({ from, to });
      const older = this.latestDayBefore(from);
      const nextBefore = older === undefined ? null : plusDays(older, 1);
      if (days.length > 0 || nextBefore === null) return { days, nextBefore };
      to = nextBefore;
    }
  }
}
