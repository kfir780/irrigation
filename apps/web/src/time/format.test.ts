import { expect, it } from 'vitest';
import { formatTime, minutesUntil } from './format.ts';

it('shows the time at home, in winter and in summer', () => {
  expect(formatTime(new Date('2026-12-17T16:42:00Z'))).toBe('18:42');
  expect(formatTime(new Date('2026-07-01T16:42:00Z'))).toBe('19:42');
  expect(formatTime(new Date('2026-12-17T22:05:00Z'))).toBe('00:05');
});

it.each([
  ['12 minutes', 12 * 60, 12],
  ['12 minutes on a phone clock that is 5 s behind', 12 * 60 + 5, 12],
  ['a few seconds', 5, 1],
  ['a time that has passed', -60, 1],
])('rounds %s', (_name, seconds, expected) => {
  const now = new Date('2026-12-17T16:00:00Z');
  expect(minutesUntil(new Date(now.getTime() + seconds * 1000), now)).toBe(expected);
});
