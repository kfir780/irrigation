import type { Day } from '@irrigation/contract';
import { sql } from 'drizzle-orm';
import { check, index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

// Data model (DESIGN.md §6). After a change here, run `pnpm --filter @irrigation/backend
// db:generate` to add a migration; never edit one that has already been applied.
// Timestamps are UTC ISO 8601 strings.

/** Zone taps only: the main tap is known to the firmware alone. */
export const taps = sqliteTable('taps', {
  id: integer('id').primaryKey(),
  name: text('name').notNull(),
});

export const schedules = sqliteTable('schedules', {
  // AUTOINCREMENT never reuses the id of a deleted schedule, so a new schedule
  // cannot be mistaken for an old one that still has events.
  id: integer('id').primaryKey({ autoIncrement: true }),
  tapId: integer('tap_id')
    .notNull()
    .references(() => taps.id),
  /** JSON array, e.g. ["SUN","WED"]. */
  days: text('days', { mode: 'json' }).$type<Day[]>().notNull(),
  /** Local wall-clock HH:mm (Asia/Jerusalem). */
  startTime: text('start_time').notNull(),
  durationSec: integer('duration_sec').notNull(),
  enabled: integer('enabled', { mode: 'boolean' }).notNull(),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

/** The desired mode. Exactly one row, id 1, inserted by the first migration. */
export const system = sqliteTable(
  'system',
  {
    id: integer('id').primaryKey(),
    active: integer('active', { mode: 'boolean' }).notNull(),
  },
  (table) => [check('system_single_row', sql`${table.id} = 1`)],
);

/** The last three are about the ESP32 itself: source `device`, no tap. */
export const EVENT_TYPES = [
  'opened',
  'closed',
  'skipped',
  'rejected',
  'offline',
  'online',
  'restarted',
] as const;
export const EVENT_SOURCES = ['schedule', 'manual', 'timeout', 'system', 'boot', 'device'] as const;

export const events = sqliteTable(
  'events',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    tapId: integer('tap_id').references(() => taps.id),
    type: text('type', { enum: EVENT_TYPES }).notNull(),
    source: text('source', { enum: EVENT_SOURCES }).notNull(),
    /** Not a foreign key: history outlives a deleted schedule. */
    scheduleId: integer('schedule_id'),
    /** Local date (YYYY-MM-DD) on which the occurrence starts. */
    occurrenceDate: text('occurrence_date'),
    reason: text('reason'),
    /** On `opened`, `online` and `restarted`: the device's bootId. Another one later means that it restarted. */
    bootId: text('boot_id'),
    /** The command that caused the event, if any (DESIGN.md §6). */
    commandId: text('command_id'),
    /**
     * On `skipped`: when the run should have started. `at` is when it was logged, which can be
     * days later. Null on events saved before this column existed.
     */
    scheduledAt: text('scheduled_at'),
    at: text('at').notNull(),
  },
  (table) => [
    // One run per occurrence. Other events of the run (e.g. closed) may share the keys.
    uniqueIndex('events_occurrence_unique')
      .on(table.scheduleId, table.occurrenceDate)
      .where(sql`${table.type} IN ('opened', 'skipped')`),
    // For the history, which is read by time.
    index('events_at').on(table.at),
    // For a tap's latest event, read on every report: it can be far back among other events.
    index('events_tap_id').on(table.tapId),
  ],
);
