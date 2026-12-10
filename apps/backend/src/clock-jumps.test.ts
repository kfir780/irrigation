import Fastify from 'fastify';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ClockJumps, JUMP_CHECK_INTERVAL_MS, JUMP_TOLERANCE_MS } from './clock-jumps.js';

let wallMs: number;
let realMs: number;
let clockJumps: ClockJumps;
const jumped = vi.fn();
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  jumped.mockReset();
  wallMs = Date.parse('2026-12-10T04:00:00.000Z');
  realMs = 5000;
  const clock = { now: () => new Date(wallMs) };
  clockJumps = new ClockJumps(clock, () => realMs, Fastify({ logger: false }).log);
  clockJumps.onJump(jumped);
});
afterEach(() => {
  clockJumps.stop();
  vi.useRealTimers();
});

it('returns the current time', () => {
  wallMs += 1234;
  expect(clockJumps.check()).toEqual(new Date(wallMs));
});

it.each([3_600_000, -3_600_000, 400, -400])('tells a jump of %d ms once', (jumpMs) => {
  wallMs += 60_000 + jumpMs;
  realMs += 60_000;
  clockJumps.check();
  clockJumps.check();
  expect(jumped.mock.calls).toEqual([[jumpMs]]);
});

it('does not take passing time or a tiny correction for a jump', () => {
  wallMs += 86_400_000 + JUMP_TOLERANCE_MS;
  realMs += 86_400_000;
  clockJumps.check();
  expect(jumped).not.toHaveBeenCalled();
});

it('adds up tiny corrections', () => {
  for (let i = 0; i < 3; i++) {
    wallMs += 100;
    clockJumps.check();
  }
  expect(jumped.mock.calls).toEqual([[300]]);
});

it('checks by itself every second, until it is stopped', () => {
  clockJumps.start();
  wallMs += 3_600_000;
  vi.advanceTimersByTime(JUMP_CHECK_INTERVAL_MS);
  expect(jumped).toHaveBeenCalledOnce();
  clockJumps.stop();
  expect(vi.getTimerCount()).toBe(0);
});
