import Fastify from 'fastify';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CLOCK_CHECK_INTERVAL_MS, ClockSync } from './clock-sync.js';

let fileExists: boolean;
let clockSync: ClockSync;
const synced = vi.fn();
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  synced.mockReset();
  fileExists = false;
  clockSync = new ClockSync(() => fileExists, Fastify({ logger: false }).log);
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
