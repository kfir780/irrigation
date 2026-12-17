import { expect, it } from 'vitest';
import { HOME_HREF, parseRoute, tapHref } from './router.ts';

it('finds the screen that a link leads to', () => {
  expect(parseRoute(HOME_HREF)).toEqual({ screen: 'home' });
  expect(parseRoute(tapHref(12))).toEqual({ screen: 'tap', tapId: 12 });
});

it.each(['', '#', '#/taps', '#/taps/', '#/taps/0', '#/taps/x', '#/taps/1/more', '#/other'])(
  'shows the home screen for %j',
  (hash) => {
    expect(parseRoute(hash)).toEqual({ screen: 'home' });
  },
);
