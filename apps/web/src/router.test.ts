import { expect, it } from 'vitest';
import { HISTORY_HREF, HOME_HREF, parseRoute, tapHref } from './router.ts';

it('finds the screen that a link leads to', () => {
  expect(parseRoute(HOME_HREF)).toEqual({ screen: 'home' });
  expect(parseRoute(HISTORY_HREF)).toEqual({ screen: 'history' });
  expect(parseRoute(tapHref(12))).toEqual({ screen: 'tap', tapId: 12 });
});

it.each([
  '',
  '#',
  '#/taps',
  '#/taps/',
  '#/taps/0',
  '#/taps/x',
  '#/taps/1/more',
  '#/other',
  '#/history/1',
])('shows the home screen for %j', (hash) => {
  expect(parseRoute(hash)).toEqual({ screen: 'home' });
});
