import type { Tap, TapId } from '@irrigation/contract';
import { eq } from 'drizzle-orm';
import type { Database } from '../db/database.js';
import { taps } from '../db/schema.js';

export function createTapRepository(db: Database) {
  return {
    list(): Tap[] {
      return db.select().from(taps).orderBy(taps.id).all();
    },

    find(id: TapId): Tap | undefined {
      return db.select().from(taps).where(eq(taps.id, id)).get();
    },

    /** Returns the renamed tap, or undefined if it does not exist. */
    rename(id: TapId, name: string): Tap | undefined {
      return db.update(taps).set({ name }).where(eq(taps.id, id)).returning().get();
    },
  };
}

export type TapRepository = ReturnType<typeof createTapRepository>;
