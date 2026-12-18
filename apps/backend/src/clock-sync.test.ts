import Fastify from 'fastify';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CLOCK_CHECK_INTERVAL_MS, CLOCK_WAIT_REMINDER_MS, ClockSync } from './clock-sync.js';

let fileExists: boolean;
let clockSync: ClockSync;
let warn: ReturnType<typeof vi.spyOn>;
const synced = vi.fn();
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  synced.mockReset();
  fileExists = false;
  const { log } = Fastify({ logger: false });
  warn = vi.spyOn(log, 'warn');
  clockSync = new ClockSync(() => fileExists, log, 'the file /run/synchronized');
  clockSync.onSynced(synced);
});
afterEach(() => {
  clockSync.stop();
  vi.useRealTimers();
});

const nextCheck = () => vi.advanceTimersByTime(CLOCK_CHECK_INTERVAL_MS);

it('knows at once if the clock is already synced, and stops checking', () => {
  fileExists = true;
  clockSync.start();
  expect(clockSync.isSynced()).toBe(true);
  expect(synced).not.toHaveBeenCalled(); // The time did not just change.
  expect(vi.getTimerCount()).toBe(0);
});

it('waits until the clock is synced, and tells it once', () => {
  clockSync.start();
  nextCheck();
  expect([clockSync.isSynced(), synced.mock.calls.length]).toEqual([false, 0]);
  fileExists = true;
  nextCheck();
  nextCheck();
  expect([clockSync.isSynced(), synced.mock.calls.length]).toEqual([true, 1]);
  expect(vi.getTimerCount()).toBe(0);
});

it('stays synced if the file disappears', () => {
  fileExists = true;
  clockSync.start();
  fileExists = false;
  nextCheck();
  expect(clockSync.isSynced()).toBe(true);
});

it('tells the other listeners if one fails', () => {
  const other = vi.fn();
  clockSync.onSynced(other);
  synced.mockImplementation(() => {
    throw new Error('disk full');
  });
  clockSync.start();
  fileExists = true;
  nextCheck();
  expect(other).toHaveBeenCalledOnce();
  expect(clockSync.isSynced()).toBe(true);
});

it('stops checking on shutdown', () => {
  clockSync.start();
  clockSync.stop();
  expect(vi.getTimerCount()).toBe(0);
});

it('says what it waits for, and says it again every 10 minutes until the clock is synced', () => {
  clockSync.start();
  expect(warn).toHaveBeenCalledTimes(1);
  expect(warn).toHaveBeenLastCalledWith(
    { waitingFor: 'the file /run/synchronized', waitedSec: 0 },
    expect.stringContaining('waiting for the clock to be synced'),
  );

  vi.advanceTimersByTime(CLOCK_WAIT_REMINDER_MS - CLOCK_CHECK_INTERVAL_MS);
  expect(warn).toHaveBeenCalledTimes(1);
  nextCheck();
  expect(warn).toHaveBeenCalledTimes(2);
  expect(warn).toHaveBeenLastCalledWith(
    { waitingFor: 'the file /run/synchronized', waitedSec: 600 },
    expect.any(String),
  );

  fileExists = true;
  vi.advanceTimersByTime(CLOCK_WAIT_REMINDER_MS);
  expect(warn).toHaveBeenCalledTimes(2);
});
