import { expect, it } from 'vitest';
import { tapClosePath, tapOpenPath, tapPath, tapSchedulePath, tapSchedulesPath } from './paths.js';

it('puts the ids into the paths', () => {
  expect(tapPath(3)).toBe('/taps/3');
  expect(tapOpenPath(3)).toBe('/taps/3/open');
  expect(tapClosePath(3)).toBe('/taps/3/close');
  expect(tapSchedulesPath(3)).toBe('/taps/3/schedules');
  expect(tapSchedulePath(3, 12)).toBe('/taps/3/schedules/12');
});
