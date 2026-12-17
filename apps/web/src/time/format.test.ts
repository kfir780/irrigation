import { expect, it } from 'vitest';
import { formatDayAndTime, formatTime, minutesUntil } from './format.ts';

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

it.each([
  ['2026-12-17T21:59:00Z', 'היום 23:59'],
  ['2026-12-17T22:00:00Z', 'מחר 00:00'],
  ['2026-12-19T04:00:00Z', 'יום שבת 06:00'],
  ['2026-12-23T04:00:00Z', 'יום רביעי 06:00'],
  ['2026-12-24T04:00:00Z', 'יום חמישי 24.12 06:00'],
])('says when %s is, seen from Thursday evening', (date, expected) => {
  expect(formatDayAndTime(new Date(date), new Date('2026-12-17T16:30:00Z'))).toBe(expected);
});

it('counts calendar days, also when the clock changes in between', () => {
  // Summer time starts on Friday, March 26, 2027: that day has 23 hours.
  const thursday = new Date('2027-03-25T21:30:00Z'); // 23:30
  expect(formatDayAndTime(new Date('2027-03-26T03:00:00Z'), thursday)).toBe('מחר 06:00');
  expect(formatDayAndTime(new Date('2027-03-27T03:00:00Z'), thursday)).toBe('יום שבת 06:00');
});
