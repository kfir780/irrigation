import type { ScheduleId, TapId } from '@irrigation/contract';
import { and, desc, eq, inArray } from 'drizzle-orm';
import type { Database } from '../db/database.js';
import { events } from '../db/schema.js';

export type Event = typeof events.$inferSelect;
export type NewEvent = Omit<typeof events.$inferInsert, 'id' | 'at'>;

/** The event log: rows are only added, never changed or deleted. */
export function createEventRepository(db: Database) {
  return {
    /**
     * Throws if the event is a second `opened` or `skipped` for the same
     * schedule occurrence (unique index, DESIGN.md §6).
     */
    add(event: NewEvent, at: Date): Event {
      return db
        .insert(events)
        .values({ ...event, at: at.toISOString() })
        .returning()
        .get();
    },

    /**
     * The `opened` or `skipped` event of an occurrence. If there is one, the
     * occurrence is already handled and must not run again (DESIGN.md §7).
     */
    findHandled(scheduleId: ScheduleId, occurrenceDate: string): Event | undefined {
      return db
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
    },

    /**
     * The tap's latest `opened` event: for an open tap, it tells whether a
     * schedule or a person opened it, also after a backend restart. Latest by
     * id, not by time, so a clock correction cannot change the answer.
     */
    findLastOpened(tapId: TapId): Event | undefined {
      return db
        .select()
        .from(events)
        .where(and(eq(events.tapId, tapId), eq(events.type, 'opened')))
        .orderBy(desc(events.id))
        .limit(1)
        .get();
    },
  };
}

export type EventRepository = ReturnType<typeof createEventRepository>;
