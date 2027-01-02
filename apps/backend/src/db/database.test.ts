import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tapListSchema } from '@irrigation/contract';
import BetterSqlite3 from 'better-sqlite3';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type Database, IN_MEMORY, openDatabase } from './database.js';
import { events, schedules, system, taps } from './schema.js';

const AT = '2026-12-09T04:00:00.000Z';

const schedule = {
  tapId: 1,
  days: ['SUN', 'WED'],
  startTime: '06:00',
  durationSec: 600,
  enabled: true,
  createdAt: AT,
  updatedAt: AT,
} satisfies typeof schedules.$inferInsert;

const opened = {
  tapId: 1,
  type: 'opened',
  source: 'schedule',
  scheduleId: 1,
  occurrenceDate: '2026-12-09',
  at: AT,
} satisfies typeof events.$inferInsert;

describe('a new database', () => {
  let db: Database;
  beforeEach(() => {
    db = openDatabase(IN_MEMORY);
  });
  afterEach(() => {
    db.$client.close();
  });

  it('has 6 taps, ids 1 to 6, named "Tap 1" to "Tap 6"', () => {
    const rows = db.select().from(taps).orderBy(taps.id).all();
    expect(rows).toEqual([1, 2, 3, 4, 5, 6].map((id) => ({ id, name: `Tap ${String(id)}` })));
    expect(tapListSchema.parse(rows)).toEqual(rows);
  });

  it('starts inactive, with no schedules or events', () => {
    expect(db.select().from(system).all()).toEqual([{ id: 1, active: false }]);
    expect(db.select().from(schedules).all()).toEqual([]);
    expect(db.select().from(events).all()).toEqual([]);
  });

  it('allows only one system row', () => {
    expect(() => db.insert(system).values({ id: 2, active: true }).run()).toThrow();
    expect(() => db.insert(system).values({ active: true }).run()).toThrow();
    expect(db.select().from(system).all()).toHaveLength(1);
  });

  it('stores a schedule and reads it back with the same types', () => {
    const inserted = db.insert(schedules).values(schedule).returning().get();
    expect(inserted).toEqual({ id: 1, ...schedule });
    expect(db.select().from(schedules).all()).toEqual([inserted]);
  });

  it('rejects schedules and events of an unknown tap', () => {
    expect(() =>
      db
        .insert(schedules)
        .values({ ...schedule, tapId: 7 })
        .run(),
    ).toThrow();
    expect(() =>
      db
        .insert(events)
        .values({ ...opened, tapId: 7 })
        .run(),
    ).toThrow();
  });

  it('keeps the events of a deleted schedule and never reuses its id', () => {
    const first = db.insert(schedules).values(schedule).returning().get();
    db.insert(events)
      .values({ ...opened, scheduleId: first.id })
      .run();
    db.delete(schedules).where(eq(schedules.id, first.id)).run();

    expect(db.select().from(events).all()).toMatchObject([{ scheduleId: first.id }]);
    expect(db.insert(schedules).values(schedule).returning().get().id).toBeGreaterThan(first.id);
  });

  describe('one run per occurrence', () => {
    beforeEach(() => {
      db.insert(events).values(opened).run();
    });

    it.each(['opened', 'skipped'] as const)('rejects a second event of type %s', (type) => {
      expect(() =>
        db
          .insert(events)
          .values({ ...opened, type })
          .run(),
      ).toThrow();
      expect(db.select().from(events).all()).toHaveLength(1);
    });

    it.each([
      ['closed for the same occurrence', { type: 'closed' }],
      ['another date', { occurrenceDate: '2026-12-13' }],
      ['another schedule', { scheduleId: 2 }],
    ] as const)('allows %s', (_name, change) => {
      db.insert(events)
        .values({ ...opened, ...change })
        .run();
      expect(db.select().from(events).all()).toHaveLength(2);
    });

    it('allows any number of manual opens, which have no occurrence', () => {
      const manual = { tapId: 1, type: 'opened', source: 'manual', at: AT } as const;
      db.insert(events).values([manual, manual]).run();
      expect(db.select().from(events).all()).toHaveLength(3);
    });
  });
});

describe('a database file', () => {
  let dir: string;
  let db: Database | undefined;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'irrigation-db-'));
  });
  afterEach(() => {
    db?.$client.close();
    db = undefined;
    rmSync(dir, { recursive: true, force: true });
  });

  it('is created with its directory, and keeps its data when reopened', () => {
    const path = join(dir, 'data', 'irrigation.db');
    db = openDatabase(path);
    db.update(system).set({ active: true }).run();
    db.update(taps).set({ name: 'Lawn' }).where(eq(taps.id, 3)).run();
    db.$client.close();

    db = openDatabase(path);
    expect(db.select().from(system).all()).toEqual([{ id: 1, active: true }]);
    expect(db.select().from(taps).all()).toHaveLength(6);
    expect(db.select().from(taps).where(eq(taps.id, 3)).get()?.name).toBe('Lawn');
  });

  it('uses WAL, syncs every commit and enforces foreign keys', () => {
    db = openDatabase(join(dir, 'irrigation.db'));
    expect(db.$client.pragma('journal_mode', { simple: true })).toBe('wal');
    expect(db.$client.pragma('synchronous', { simple: true })).toBe(2); // FULL
    expect(db.$client.pragma('foreign_keys', { simple: true })).toBe(1);
  });

  /** A database as an older version left it: only its first migrations were applied. */
  function createOldDatabase(path: string, migrationCount: number): BetterSqlite3.Database {
    const folder = join(dir, 'old-migrations');
    cpSync(fileURLToPath(new URL('../../drizzle', import.meta.url)), folder, { recursive: true });
    const journalPath = join(folder, 'meta', '_journal.json');
    const journal = JSON.parse(readFileSync(journalPath, 'utf8')) as { entries: unknown[] };
    journal.entries = journal.entries.slice(0, migrationCount);
    writeFileSync(journalPath, JSON.stringify(journal));

    const client = new BetterSqlite3(path);
    migrate(drizzle({ client }), { migrationsFolder: folder });
    return client;
  }

  it('keeps the events saved before scheduled_at existed, without a planned time', () => {
    const path = join(dir, 'irrigation.db');
    const old = createOldDatabase(path, 3);
    old
      .prepare(
        `INSERT INTO events (tap_id, type, source, schedule_id, occurrence_date, reason, boot_id, command_id, at)
         VALUES (1, 'opened', 'manual', NULL, NULL, NULL, '0a1b2c3d', 'some-command', @at),
                (2, 'skipped', 'schedule', 5, '2026-12-08', 'NOT_RUNNING', NULL, NULL, @at)`,
      )
      .run({ at: AT });
    const before = old.prepare('SELECT * FROM events ORDER BY id').all() as object[];
    old.close();

    db = openDatabase(path);
    const after = db.$client.prepare('SELECT * FROM events ORDER BY id').all();
    expect(before).toHaveLength(2);
    expect(after).toEqual(before.map((row) => ({ ...row, scheduled_at: null })));
  });
});
