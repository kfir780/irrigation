import type { Schedule, ScheduleId, ScheduleInput, TapId } from '@irrigation/contract';
import { and, eq } from 'drizzle-orm';
import type { Database } from '../db/database.js';
import { schedules } from '../db/schema.js';

/**
 * A single schedule is always addressed by tap and id together, so a schedule
 * that belongs to another tap is simply not found (DESIGN.md §5).
 * Callers pass the time (`at`) from the injected clock.
 */
export function createScheduleRepository(db: Database) {
  const ofTap = (tapId: TapId, id: ScheduleId) =>
    and(eq(schedules.tapId, tapId), eq(schedules.id, id));

  return {
    list(): Schedule[] {
      return db.select().from(schedules).orderBy(schedules.id).all();
    },

    /** Enabled and disabled alike, as the overlap check needs (DESIGN.md §2). */
    listByTap(tapId: TapId): Schedule[] {
      return db
        .select()
        .from(schedules)
        .where(eq(schedules.tapId, tapId))
        .orderBy(schedules.id)
        .all();
    },

    find(tapId: TapId, id: ScheduleId): Schedule | undefined {
      return db.select().from(schedules).where(ofTap(tapId, id)).get();
    },

    create(tapId: TapId, input: ScheduleInput, at: Date): Schedule {
      const now = at.toISOString();
      const { days, startTime, durationSec, enabled } = input;
      return db
        .insert(schedules)
        .values({ tapId, days, startTime, durationSec, enabled, createdAt: now, updatedAt: now })
        .returning()
        .get();
    },

    /** Returns the updated schedule, or undefined if the tap has no such schedule. */
    update(
      tapId: TapId,
      id: ScheduleId,
      changes: Partial<ScheduleInput>,
      at: Date,
    ): Schedule | undefined {
      const { days, startTime, durationSec, enabled } = changes;
      return db
        .update(schedules)
        .set({ days, startTime, durationSec, enabled, updatedAt: at.toISOString() })
        .where(ofTap(tapId, id))
        .returning()
        .get();
    },

    /** Returns false if the tap has no such schedule. */
    delete(tapId: TapId, id: ScheduleId): boolean {
      return db.delete(schedules).where(ofTap(tapId, id)).run().changes > 0;
    },
  };
}

export type ScheduleRepository = ReturnType<typeof createScheduleRepository>;
