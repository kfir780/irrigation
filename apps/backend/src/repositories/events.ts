import type { ScheduleId, TapId } from '@irrigation/contract';
import {
  and,
  asc,
  between,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNull,
  lt,
  max,
  min,
  notInArray,
} from 'drizzle-orm';
import type { Database } from '../db/database.js';
import { events } from '../db/schema.js';
import type { ScheduleRun } from '../device/sent-commands.js';

export type Event = typeof events.$inferSelect;
export type NewEvent = Omit<typeof events.$inferInsert, 'id' | 'at'>;

function ofTap(tapId: TapId | null) {
  return tapId === null ? isNull(events.tapId) : eq(events.tapId, tapId);
}

/** The event log: rows are only added, never changed or deleted. */
export class EventRepository {
  private readonly listeners: (() => void)[] = [];

  constructor(private readonly db: Database) {}

  /**
   * Throws if the event is a second `opened` or `skipped` for the same
   * schedule occurrence (unique index, DESIGN.md §6). The listeners are only called once the
   * event is in the database.
   */
  add(event: NewEvent, at: Date): Event {
    const added = this.db
      .insert(events)
      .values({ ...event, at: at.toISOString() })
      .returning()
      .get();
    for (const listener of this.listeners) listener();
    return added;
  }

  /** Called after every event that is saved through this repository. */
  onAdded(listener: () => void): void {
    this.listeners.push(listener);
  }

  /** The whole log, oldest first: by id, so a clock correction cannot change the order. */
  list(): Event[] {
    return this.db.select().from(events).orderBy(events.id).all();
  }

  /** The first and last saved event (by id) with a time in [from, to). */
  findIdRange(from: Date, to: Date): { readonly first: number; readonly last: number } | undefined {
    const range = this.db
      .select({ first: min(events.id), last: max(events.id) })
      .from(events)
      .where(and(gte(events.at, from.toISOString()), lt(events.at, to.toISOString())))
      .get();
    if (!range || range.first === null || range.last === null) return undefined;
    return { first: range.first, last: range.last };
  }

  /** In the order they were saved. */
  listByIds(first: number, last: number): Event[] {
    return this.db
      .select()
      .from(events)
      .where(between(events.id, first, last))
      .orderBy(asc(events.id))
      .all();
  }

  /** The skipped runs that were logged in [from, to). */
  listSkipped(from: Date, to: Date): Event[] {
    return this.db
      .select()
      .from(events)
      .where(
        and(
          eq(events.type, 'skipped'),
          gte(events.at, from.toISOString()),
          lt(events.at, to.toISOString()),
        ),
      )
      .all();
  }

  /** The latest event before this time that is not just the end of something. */
  findLastStartBefore(time: Date): Event | undefined {
    return this.db
      .select()
      .from(events)
      .where(and(lt(events.at, time.toISOString()), notInArray(events.type, ['closed', 'online'])))
      .orderBy(desc(events.at), desc(events.id))
      .limit(1)
      .get();
  }

  /** The last event of these types saved before this one. `tapId` null: about the device itself. */
  findPrevious(tapId: TapId | null, types: Event['type'][], beforeId: number): Event | undefined {
    return this.db
      .select()
      .from(events)
      .where(and(ofTap(tapId), inArray(events.type, types), lt(events.id, beforeId)))
      .orderBy(desc(events.id))
      .limit(1)
      .get();
  }

  /** The first event of this type saved after this one. `tapId` null: about the device itself. */
  findNext(tapId: TapId | null, type: Event['type'], afterId: number): Event | undefined {
    return this.db
      .select()
      .from(events)
      .where(and(ofTap(tapId), eq(events.type, type), gt(events.id, afterId)))
      .orderBy(asc(events.id))
      .limit(1)
      .get();
  }

  /**
   * The `opened` or `skipped` event of an occurrence. If there is one, the
   * occurrence is already handled and must not run again (DESIGN.md §7).
   */
  findHandled(scheduleId: ScheduleId, occurrenceDate: string): Event | undefined {
    return this.db
      .select()
      .from(events)
      .where(
        and(
          eq(events.scheduleId, scheduleId),
          eq(events.occurrenceDate, occurrenceDate),
          inArray(events.type, ['opened', 'skipped']),
        ),
      )
      .get();
  }

  /**
   * The occurrences from this local date on that must not be started anymore: they ran, were
   * skipped, or the device rejected them.
   */
  listAttempted(fromDate: string): ScheduleRun[] {
    return this.db
      .select({ scheduleId: events.scheduleId, occurrenceDate: events.occurrenceDate })
      .from(events)
      .where(
        and(
          gte(events.occurrenceDate, fromDate),
          inArray(events.type, ['opened', 'skipped', 'rejected']),
        ),
      )
      .all()
      .flatMap(({ scheduleId, occurrenceDate }) =>
        scheduleId === null || occurrenceDate === null ? [] : [{ scheduleId, occurrenceDate }],
      );
  }

  /** The latest event about the device itself. Without a tap, so that the index finds it fast. */
  private findLastOfDevice(types: Event['type'][]): Event | undefined {
    return this.db
      .select()
      .from(events)
      .where(and(isNull(events.tapId), inArray(events.type, types)))
      .orderBy(desc(events.id))
      .limit(1)
      .get();
  }

  /** Whether the device is offline, according to the log. */
  findLastConnection(): Event | undefined {
    return this.findLastOfDevice(['offline', 'online']);
  }

  /** Has the bootId of the device's last known boot. */
  findLastRestart(): Event | undefined {
    return this.findLastOfDevice(['restarted']);
  }

  /** The tap's latest `opened` or `closed` event: whether it is open, according to the log. */
  findLastChange(tapId: TapId): Event | undefined {
    return this.db
      .select()
      .from(events)
      .where(and(eq(events.tapId, tapId), inArray(events.type, ['opened', 'closed'])))
      .orderBy(desc(events.id))
      .limit(1)
      .get();
  }

  /**
   * The tap's latest `opened` event: for an open tap, it tells whether a
   * schedule or a person opened it, also after a backend restart. Latest by
   * id, not by time, so a clock correction cannot change the answer.
   */
  findLastOpened(tapId: TapId): Event | undefined {
    return this.db
      .select()
      .from(events)
      .where(and(eq(events.tapId, tapId), eq(events.type, 'opened')))
      .orderBy(desc(events.id))
      .limit(1)
      .get();
  }
}
