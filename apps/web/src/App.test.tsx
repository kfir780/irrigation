import type { SseTapState } from '@irrigation/contract';
import { act, render, screen } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { App } from './App.tsx';
import { LiveConnection } from './live/live-connection.ts';
import { FakeLiveSources } from './testing/fake-live-source.ts';
import { systemState } from './testing/states.ts';
import { strings } from './text/strings.ts';

const NOW = new Date('2026-12-17T16:30:00Z');

let sources: FakeLiveSources;

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  sources = new FakeLiveSources();
  render(<App connection={new LiveConnection(sources.open)} />, { wrapper: StrictMode });
});
afterEach(() => {
  vi.useRealTimers();
});

function receiveTap(tap: Partial<SseTapState>, online = true): void {
  act(() => {
    sources.latest.receiveState(
      systemState({ online, taps: [{ tapId: 1, name: 'דשא', open: true, ...tap }] }),
    );
  });
}

const cardTexts = () => screen.queryAllByRole('listitem').map((card) => card.textContent);

it('shows the title on the page and in the browser tab', () => {
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(strings.appTitle);
  expect(document.title).toBe(strings.appTitle);
});

it('shows no taps before the first state, then every tap', () => {
  expect(screen.getByRole('status').textContent).toBe(strings.connecting);
  expect(cardTexts()).toEqual([]);
  act(() => {
    sources.latest.receiveState(systemState());
  });
  expect(screen.queryByRole('status')).toBeNull();
  expect(cardTexts()).toEqual(['דשא' + strings.tapClosed, 'Roses' + strings.tapClosed]);
});

it('shows until when an open tap waters, and counts down', () => {
  receiveTap({ source: 'schedule', endsAt: '2026-12-17T16:42:00.000Z' });
  expect(cardTexts()).toEqual([
    'דשא' + strings.wateringUntil('18:42', 12) + strings.openedBySchedule,
  ]);
  act(() => {
    vi.advanceTimersByTime(60_000);
  });
  expect(cardTexts()).toEqual([
    'דשא' + strings.wateringUntil('18:42', 11) + strings.openedBySchedule,
  ]);
});

it('says that the end time is on its way, but not while the device is offline', () => {
  receiveTap({ source: 'manual' });
  expect(cardTexts()).toEqual(['דשא' + strings.wateringUpdating + strings.openedManually]);
  receiveTap({ source: 'manual' }, false);
  expect(cardTexts()).toEqual(['דשא' + strings.watering + strings.openedManually]);
});

it('keeps the taps on screen while reconnecting, and says that they may be outdated', () => {
  act(() => {
    sources.latest.receiveState(systemState());
  });
  act(() => {
    sources.latest.fail();
  });
  expect(screen.getByRole('status').textContent).toBe(strings.reconnecting + strings.mayBeOutdated);
  expect(cardTexts()).toHaveLength(2);
});

it('keeps only one stream open, although StrictMode mounts the app twice', () => {
  expect(sources.all.filter(({ closed }) => !closed)).toHaveLength(1);
});
