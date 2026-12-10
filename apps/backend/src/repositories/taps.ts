import type { Tap, TapId } from '@irrigation/contract';
import { eq } from 'drizzle-orm';
import type { Database } from '../db/database.js';
import { taps } from '../db/schema.js';

export class TapRepository {
  constructor(private readonly db: Database) {}

  list(): Tap[] {
    return this.db.select().from(taps).orderBy(taps.id).all();
  }

  find(id: TapId): Tap | undefined {
    return this.db.select().from(taps).where(eq(taps.id, id)).get();
  }

  /** Returns the renamed tap, or undefined if it does not exist. */
  rename(id: TapId, name: string): Tap | undefined {
    return this.db.update(taps).set({ name }).where(eq(taps.id, id)).returning().get();
  }
}
