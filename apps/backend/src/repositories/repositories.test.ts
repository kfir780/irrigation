import { scheduleSchema, type ScheduleInput } from '@irrigation/contract';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type Database, IN_MEMORY, openDatabase } from '../db/database.js';
import { system } from '../db/schema.js';
import { EventRepository, type NewEvent } from './events.js';
import { ScheduleRepository } from './schedules.js';
import { SystemRepository } from './system.js';
import { TapRepository } from './taps.js';

const T1 = new Date('2026-12-09T04:00:00.000Z');
const T2 = new Date('2026-12-09T05:30:00.000Z');

let db: Database;
beforeEach(() => {
  db = openDatabase(IN_MEMORY);
});
afterEach(() => {
  db.$client.close();
});

describe('tap repository', () => {
  it('lists the taps by id and finds one', () => {
    const taps = new TapRepository(db);
    expect(taps.list().map((tap) => tap.id)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(taps.find(2)).toEqual({ id: 2, name: 'Tap 2' });
    expect(taps.find(7)).toBeUndefined();
  });

  it('renames only the given tap', () => {
    const taps = new TapRepository(db);
    expect(taps.rename(3, 'Lawn')).toEqual({ id: 3, name: 'Lawn' });
    expect(taps.list().map((tap) => tap.name)).toEqual([
      'Tap 1',
      'Tap 2',
      'Lawn',
      'Tap 4',
      'Tap 5',
      'Tap 6',
    ]);
  });

  it('returns undefined when renaming an unknown tap', () => {
    expect(new TapRepository(db).rename(7, 'Lawn')).toBeUndefined();
  });
});

describe('schedule repository', () => {
  const input: ScheduleInput = {
    days: ['SUN', 'WED'],
    startTime: '06:00',
    durationSec: 600,
    enabled: true,
  };

  it('creates a schedule that matches the contract', () => {
    const schedules = new ScheduleRepository(db);
    const created = schedules.create(1, input, T1);
    expect(created).toEqual({
      id: created.id,
      tapId: 1,
      ...input,
      createdAt: T1.toISOString(),
      updatedAt: T1.toISOString(),
    });
    expect(scheduleSchema.parse(created)).toEqual(created);
    expect(schedules.find(1, created.id)).toEqual(created);
  });

  it('lists all schedules, or those of one tap, including disabled ones', () => {
    const schedules = new ScheduleRepository(db);
    expect(schedules.list()).toEqual([]);
    const a = schedules.create(2, input, T1);
    const b = schedules.create(1, input, T1);
    const c = schedules.create(2, { ...input, enabled: false }, T1);
    expect(schedules.list()).toEqual([a, b, c]);
    expect(schedules.listByTap(2)).toEqual([a, c]);
    expect(schedules.listByTap(3)).toEqual([]);
  });

  it('replaces every field and updatedAt, but keeps createdAt', () => {
    const schedules = new ScheduleRepository(db);
    const created = schedules.create(1, input, T1);
    const other = schedules.create(1, input, T1);
    const next: ScheduleInput = {
      days: ['SAT'],
      startTime: '23:50',
      durationSec: 1200,
      enabled: false,
    };
    const updated = schedules.update(1, created.id, next, T2);
    expect(updated).toEqual({ ...created, ...next, updatedAt: T2.toISOString() });
    expect(schedules.list()).toEqual([updated, other]);
  });

  it('changes only enabled when only enabled is given', () => {
    const schedules = new ScheduleRepository(db);
    const created = schedules.create(1, input, T1);
    expect(schedules.update(1, created.id, { enabled: false }, T2)).toEqual({
      ...created,
      enabled: false,
      updatedAt: T2.toISOString(),
    });
  });

  it('deletes only the given schedule', () => {
    const schedules = new ScheduleRepository(db);
    const a = schedules.create(1, input, T1);
    const b = schedules.create(1, input, T1);
    expect(schedules.delete(1, a.id)).toBe(true);
    expect(schedules.delete(1, a.id)).toBe(false);
    expect(schedules.list()).toEqual([b]);
  });

  it('does not find, change or delete a schedule through another tap', () => {
    const schedules = new ScheduleRepository(db);
    const created = schedules.create(1, input, T1);
    expect(schedules.find(2, created.id)).toBeUndefined();
    expect(schedules.update(2, created.id, { enabled: false }, T2)).toBeUndefined();
    expect(schedules.delete(2, created.id)).toBe(false);
    expect(schedules.list()).toEqual([created]);
  });
});

describe('system repository', () => {
  it('starts inactive and stores the mode', () => {
    const repository = new SystemRepository(db);
    expect(repository.isActive()).toBe(false);
    repository.setActive(true);
    expect(repository.isActive()).toBe(true);
    repository.setActive(false);
    expect(repository.isActive()).toBe(false);
  });

  it('fails loudly if the row is missing', () => {
    db.delete(system).run();
    const repository = new SystemRepository(db);
    expect(() => repository.isActive()).toThrow(/system row/);
    expect(() => {
      repository.setActive(true);
    }).toThrow(/system row/);
  });
});

describe('event repository', () => {
  const run = {
    tapId: 1,
    source: 'schedule',
    scheduleId: 5,
    occurrenceDate: '2026-12-09',
  } as const;
  const manual: NewEvent = { tapId: 1, type: 'opened', source: 'manual' };

  it('adds an event with its time, and null for what is not given', () => {
    const events = new EventRepository(db);
    const event = events.add({ type: 'rejected', source: 'system', reason: 'UNKNOWN_TAP' }, T1);
    expect(event).toEqual({
      id: event.id,
      tapId: null,
      bootId: null,
      type: 'rejected',
      source: 'system',
      scheduleId: null,
      occurrenceDate: null,
      reason: 'UNKNOWN_TAP',
      commandId: null,
      scheduledAt: null,
      at: T1.toISOString(),
    });
  });

  it('lists the whole log by id, not by time', () => {
    const events = new EventRepository(db);
    expect(events.list()).toEqual([]);
    const first = events.add(manual, T2);
    const second = events.add({ ...manual, type: 'closed' }, T1); // The clock went back.
    expect(events.list()).toEqual([first, second]);
  });

  it.each(['opened', 'skipped'] as const)('finds an occurrence handled by %s', (type) => {
    const events = new EventRepository(db);
    const event = events.add({ ...run, type }, T1);
    expect(events.findHandled(5, '2026-12-09')).toEqual(event);
    expect(events.findHandled(5, '2026-12-13')).toBeUndefined();
    expect(events.findHandled(6, '2026-12-09')).toBeUndefined();
  });

  it('does not count closed as handled', () => {
    const events = new EventRepository(db);
    events.add({ ...run, type: 'closed' }, T1);
    expect(events.findHandled(5, '2026-12-09')).toBeUndefined();
  });

  it('refuses to handle the same occurrence twice', () => {
    const events = new EventRepository(db);
    const first = events.add({ ...run, type: 'opened' }, T1);
    expect(() => events.add({ ...run, type: 'skipped' }, T2)).toThrow();
    expect(events.findHandled(5, '2026-12-09')).toEqual(first);
  });

  it('tells its listeners only after an event is in the database, and never if that failed', () => {
    const events = new EventRepository(db);
    const saved: number[] = [];
    events.onAdded(() => saved.push(new EventRepository(db).list().length));
    events.add({ ...run, type: 'opened' }, T1);
    expect(saved).toEqual([1]);
    expect(() => events.add({ ...run, type: 'skipped' }, T2)).toThrow();
    expect(saved).toEqual([1]);
    events.add(manual, T2);
    expect(saved).toEqual([1, 2]);
  });

  it('finds the last opened event of a tap, ignoring other types and taps', () => {
    const events = new EventRepository(db);
    expect(events.findLastOpened(1)).toBeUndefined();
    events.add(manual, T1);
    const last = events.add({ ...run, type: 'opened' }, T2);
    events.add({ ...run, type: 'closed' }, T2);
    events.add({ ...manual, tapId: 2 }, T2);
    expect(events.findLastOpened(1)).toEqual(last);
  });

  it('finds the last opened or closed event of a tap, ignoring other types and taps', () => {
    const events = new EventRepository(db);
    expect(events.findLastChange(1)).toBeUndefined();
    const opened = events.add({ ...run, type: 'opened' }, T1);
    expect(events.findLastChange(1)).toEqual(opened);
    const closed = events.add({ ...run, type: 'closed' }, T2);
    events.add({ ...manual, type: 'rejected' }, T2);
    events.add({ ...manual, tapId: 2 }, T2);
    expect(events.findLastChange(1)).toEqual(closed);
  });

  it('takes the last added event even if the clock went back', () => {
    const events = new EventRepository(db);
    events.add({ ...run, type: 'opened' }, T2);
    const last = events.add(manual, T1);
    expect(events.findLastOpened(1)).toEqual(last);
  });
});
