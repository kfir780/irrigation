import { accessSync, constants, readdirSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import BetterSqlite3 from 'better-sqlite3';
import type { Clock } from '../clock.js';

/** How many backups are kept: two weeks of daily ones. */
export const BACKUPS_KEPT = 14;

/** irrigation-2026-12-18T01-30-00Z.db: UTC, no colons (also valid on Windows), sorts by time. */
const BACKUP_NAME = /^irrigation-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}Z\.db$/;

export class BackupError extends Error {
  override readonly name = 'BackupError';
}

function backupName(at: Date): string {
  const stamp = at.toISOString().slice(0, 19).replaceAll(':', '-');
  return `irrigation-${stamp}Z.db`;
}

/**
 * Copies the SQLite database with SQLite's online backup (DESIGN.md §11), not a file copy: in
 * WAL mode the latest changes may still be in the -wal file. Safe while the backend is running.
 */
export class DatabaseBackup {
  constructor(
    private readonly dbPath: string,
    private readonly dir: string,
    private readonly clock: Clock,
    private readonly kept = BACKUPS_KEPT,
  ) {}

  /**
   * The copy is in WAL mode like the original. Switch it to a single file (no -wal or -shm
   * next to it, so it can be copied or restored as it is), then check it.
   */
  private static finish(path: string): void {
    const copy = new BetterSqlite3(path);
    try {
      copy.pragma('journal_mode = DELETE');
      const result: unknown = copy.pragma('integrity_check', { simple: true });
      if (result !== 'ok') {
        throw new BackupError(`The backup failed its integrity check: ${String(result)}`);
      }
    } finally {
      copy.close();
    }
  }

  /** Fails with a message that says what to fix, instead of SQLite's "unable to open". */
  private checkFolder(): void {
    try {
      accessSync(this.dir, constants.W_OK);
    } catch (error) {
      throw new BackupError(
        `Cannot write to ${this.dir}: it must exist and belong to the user the backend runs as (uid 1000)`,
        { cause: error },
      );
    }
  }

  /** Deletes the oldest backups beyond `kept`. Leaves every other file alone. */
  private prune(): string[] {
    const backups = readdirSync(this.dir)
      .filter((name) => BACKUP_NAME.test(name))
      .sort();
    const old = backups.slice(0, Math.max(0, backups.length - this.kept));
    for (const name of old) rmSync(join(this.dir, name));
    return old;
  }

  /** Writes a new backup, checks it, then deletes old ones. Returns the new file's path. */
  async run(): Promise<{ readonly file: string; readonly deleted: readonly string[] }> {
    this.checkFolder();
    const file = join(this.dir, backupName(this.clock.now()));
    // Under another name until it is complete and checked, so a backup file is never half.
    const partial = `${file}.partial`;
    const source = new BetterSqlite3(this.dbPath, { fileMustExist: true });
    try {
      await source.backup(partial);
      DatabaseBackup.finish(partial);
      renameSync(partial, file);
    } catch (error) {
      for (const path of [partial, `${partial}-wal`, `${partial}-shm`])
        rmSync(path, { force: true });
      throw error;
    } finally {
      source.close();
    }
    return { file, deleted: this.prune() };
  }
}
