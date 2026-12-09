import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import BetterSqlite3 from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import * as schema from './schema.js';

/** apps/backend/drizzle, at the same relative path from src/db and dist/db. */
const MIGRATIONS_FOLDER = fileURLToPath(new URL('../../drizzle', import.meta.url));

export const IN_MEMORY = ':memory:';

/**
 * Open the SQLite file (creating it and its directory if needed) and apply
 * pending migrations. Tests pass IN_MEMORY. Close with `db.$client.close()`.
 */
export function openDatabase(path: string) {
  if (path !== IN_MEMORY) {
    mkdirSync(dirname(path), { recursive: true });
  }
  const client = new BetterSqlite3(path);
  try {
    client.pragma('journal_mode = WAL');
    // Sync every commit: a power cut must not lose an `opened` event, or the
    // scheduler would run the same occurrence again.
    client.pragma('synchronous = FULL');

    const db = drizzle({ client, schema });
    // Off during migrations: SQLite changes a table by rebuilding it, and this
    // pragma has no effect inside the migration's own transaction.
    client.pragma('foreign_keys = OFF');
    migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
    client.pragma('foreign_keys = ON');
    return db;
  } catch (error) {
    client.close();
    throw error;
  }
}

export type Database = ReturnType<typeof openDatabase>;
