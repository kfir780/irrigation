import type { Database } from '../db/database.js';
import { system } from '../db/schema.js';

/** The desired mode: one row, inserted by the first migration. */
export function createSystemRepository(db: Database) {
  return {
    isActive(): boolean {
      const row = db.select().from(system).get();
      if (!row) throw new Error('The system row is missing from the database');
      return row.active;
    },

    setActive(active: boolean): void {
      const { changes } = db.update(system).set({ active }).run();
      if (changes !== 1) throw new Error('The system row is missing from the database');
    },
  };
}

export type SystemRepository = ReturnType<typeof createSystemRepository>;
