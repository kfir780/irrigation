import { expect, it } from 'vitest';
import { schedule } from '../testing/schedules.ts';
import { findNextRun } from './next-run.ts';

const NOW = new Date('2026-12-17T16:30:00Z');

it("finds the earliest run of the tap's own schedules", () => {
  const schedules = [
    schedule({ id: 1, nextRunAt: '2026-12-20T04:00:00.000Z' }),
    schedule({ id: 2, nextRunAt: '2026-12-18T17:00:00.000Z', durationSec: 300 }),
    schedule({ id: 3, nextRunAt: '2026-12-17T17:00:00.000Z', tapId: 2 }),
  ];
  const expected = { at: new Date('2026-12-18T17:00:00Z'), durationSec: 300 };
  expect(findNextRun(schedules, 1, NOW)).toEqual(expected);
});

it('leaves out disabled schedules and starts that have passed', () => {
  const schedules = [
    schedule({ id: 1, nextRunAt: null, enabled: false }),
    schedule({ id: 2, nextRunAt: NOW.toISOString() }),
  ];
  expect(findNextRun(schedules, 1, NOW)).toBeUndefined();
});
