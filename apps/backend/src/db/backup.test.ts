import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import BetterSqlite3 from 'better-sqlite3';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { SystemRepository } from '../repositories/system.js';
import { BackupError, DatabaseBackup } from './backup.js';
import { openDatabase, type Database } from './database.js';

const clock = { now: () => new Date('2026-12-18T01:30:00.000Z') };
const NEW_BACKUP = 'irrigation-2026-12-18T01-30-00Z.db';

let dir: string;
let backupDir: string;
let dbPath: string;
let db: Database;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'backup-'));
  dbPath = join(dir, 'data', 'irrigation.db');
  db = openDatabase(dbPath);
  backupDir = join(dir, 'backups'); // A mounted folder on the Pi: it exists already.
  mkdirSync(backupDir);
});
afterEach(() => {
  db.$client.close();
  rmSync(dir, { recursive: true, force: true });
});

it('copies changes that are still in the WAL file, while the backend has it open', async () => {
  new SystemRepository(db).setActive(true); // Not checkpointed: only in irrigation.db-wal.
  expect(existsSync(`${dbPath}-wal`)).toBe(true);

  const { file } = await new DatabaseBackup(dbPath, backupDir, clock).run();

  expect(file).toBe(join(backupDir, NEW_BACKUP));
  expect(readdirSync(backupDir)).toEqual([NEW_BACKUP]); // One file: no -wal or -shm.
  const copy = new BetterSqlite3(file, { readonly: true });
  try {
    expect(copy.pragma('journal_mode', { simple: true })).toBe('delete');
    expect(copy.prepare('SELECT active FROM system').get()).toEqual({ active: 1 });
  } finally {
    copy.close();
  }
});

it('keeps only the newest backups, and leaves other files alone', async () => {
  const old = ['01', '02', '03', '04'].map((day) => `irrigation-2026-12-${day}T01-30-00Z.db`);
  for (const name of [...old, 'notes.txt', 'irrigation-manual.db']) {
    writeFileSync(join(backupDir, name), '');
  }

  const { deleted } = await new DatabaseBackup(dbPath, backupDir, clock, 3).run();

  expect(deleted).toEqual([old[0], old[1]]);
  expect(readdirSync(backupDir).sort()).toEqual(
    [old[2], old[3], NEW_BACKUP, 'irrigation-manual.db', 'notes.txt'].sort(),
  );
});

it('fails, and writes nothing, when the database does not exist', async () => {
  const backup = new DatabaseBackup(join(dir, 'missing.db'), backupDir, clock);
  await expect(backup.run()).rejects.toThrow();
  expect(readdirSync(backupDir)).toEqual([]);
});

it('says what to fix, and writes nothing, when the backup folder is missing', async () => {
  const backup = new DatabaseBackup(dbPath, join(backupDir, 'missing-folder'), clock);
  await expect(backup.run()).rejects.toThrow(BackupError);
  await expect(backup.run()).rejects.toThrow(/must exist and belong to .*uid 1000/);
  expect(readdirSync(backupDir)).toEqual([]);
});
