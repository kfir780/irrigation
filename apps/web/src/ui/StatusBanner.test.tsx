import { screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import type { LiveState } from '../live/live-reducer.ts';
import { renderUi } from '../testing/render-ui.ts';
import { systemState } from '../testing/states.ts';
import { strings } from '../text/strings.ts';
import { StatusBanner } from './StatusBanner.tsx';

const allWrong = { online: false, active: false, clockSynced: false };

it('shows nothing when all is well', () => {
  renderUi(<StatusBanner live={{ connection: 'live', system: systemState() }} />);
  expect(screen.queryByRole('status')).toBeNull();
});

it.each<[string, Pick<LiveState, 'connection' | 'system'>, string]>([
  ['connecting', { connection: 'connecting', system: undefined }, strings.connecting],
  [
    'a lost connection before any state',
    { connection: 'reconnecting', system: undefined },
    strings.reconnecting,
  ],
  [
    'a lost connection before everything else',
    { connection: 'reconnecting', system: systemState(allWrong) },
    strings.reconnecting + strings.mayBeOutdated,
  ],
  [
    'an offline device before what the device last said',
    { connection: 'live', system: systemState(allWrong) },
    strings.deviceOffline + strings.mayBeOutdated,
  ],
  [
    'an offline device that never reported its taps',
    { connection: 'live', system: systemState({ online: false, taps: [] }) },
    strings.deviceOffline,
  ],
  [
    'taps that are not known yet',
    { connection: 'live', system: systemState({ taps: [] }) },
    strings.checkingTaps,
  ],
  [
    'an inactive system before the clock',
    { connection: 'live', system: systemState({ active: false, clockSynced: false }) },
    strings.systemInactive,
  ],
  [
    'a clock that is not synced',
    { connection: 'live', system: systemState({ clockSynced: false }) },
    strings.clockNotSynced,
  ],
])('shows %s', (_name, live, text) => {
  renderUi(<StatusBanner live={live} />);
  expect(screen.getByRole('status').textContent).toBe(text);
});
