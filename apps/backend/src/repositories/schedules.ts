import type { Schedule, ScheduleId, ScheduleInput, TapId } from '@irrigation/contract';
import { and, eq } from 'drizzle-orm';
import type { Database } from '../db/database.js';
import { schedules } from '../db/schema.js';

function ofTap(tapId: TapId, id: ScheduleId) {
  return and(eq(schedules.tapId, tapId), eq(schedules.id, id));
}

/**
 * A single schedule is always addressed by tap and id together, so a schedule
 * that belongs to another tap is simply not found (DESIGN.md §5).
 * Callers pass the time (`at`) from the injected clock.
 */
export class ScheduleRepository {
  constructor(private readonly db: Database) {}

  list(): Schedule[] {
    return this.db.select().from(schedules).orderBy(schedules.id).all();
  }

  /** Enabled and disabled alike, as the overlap check needs (DESIGN.md §2). */
  listByTap(tapId: TapId): Schedule[] {
    return this.db
      .select()
      .from(schedules)
      .where(eq(schedules.tapId, tapId))
      .orderBy(schedules.id)
      .all();
  }

  find(tapId: TapId, id: ScheduleId): Schedule | undefined {
    return this.db.select().from(schedules).where(ofTap(tapId, id)).get();
  }

  create(tapId: TapId, input: ScheduleInput, at: Date): Schedule {
    const now = at.toISOString();
    const { days, startTime, durationSec, enabled } = input;
    return this.db
      .insert(schedules)
      .values({ tapId, days, startTime, durationSec, enabled, createdAt: now, updatedAt: now })
      .returning()
      .get();
  }

  /** Returns the updated schedule, or undefined if the tap has no such schedule. */
  update(
    tapId: TapId,
    id: ScheduleId,
    changes: Partial<ScheduleInput>,
    at: Date,
  ): Schedule | undefined {
    const { days, startTime, durationSec, enabled } = changes;
    return this.db
      .update(schedules)
      .set({ days, startTime, durationSec, enabled, updatedAt: at.toISOString() })
      .where(ofTap(tapId, id))
      .returning()
      .get();
  }

  /** Returns false if the tap has no such schedule. */
  delete(tapId: TapId, id: ScheduleId): boolean {
    return this.db.delete(schedules).where(ofTap(tapId, id)).run().changes > 0;
  }
}
