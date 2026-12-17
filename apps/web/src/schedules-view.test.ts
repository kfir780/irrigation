import type { SseState } from '@irrigation/contract';
import { act, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PASSED_REFETCH_MS } from './queries/use-lists.ts';
import type { QueryApi } from './queries/query-api.ts';
import { FRESH_MS } from './queries/query-client.ts';
import { FakeLiveSources } from './testing/fake-live-source.ts';
import { renderApp, settle } from './testing/render-app.ts';
import { schedule } from './testing/schedules.ts';
import { systemState } from './testing/states.ts';
import { strings } from './text/strings.ts';

const NOW = new Date('2026-12-17T16:30:00Z'); // Thursday 18:30 at home.

const listTaps = vi.fn<QueryApi['listTaps']>();
const listSchedules = vi.fn<QueryApi['listSchedules']>();
const noCommand = () => Promise.reject(new Error('No commands in these tests'));

let sources: FakeLiveSources;

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  sources = new FakeLiveSources();
  listTaps.mockReset().mockResolvedValue([
    { id: 1, name: 'דשא' },
    { id: 2, name: 'Roses' },
  ]);
  listSchedules.mockReset().mockResolvedValue([schedule()]);
});
afterEach(() => {
  window.location.hash = '';
  vi.useRealTimers();
});

async function open(hash = ''): Promise<void> {
  window.location.hash = hash;
  const commands = { openTap: noCommand, closeTap: noCommand, setActive: noCommand };
  renderApp(sources, commands, { listTaps, listSchedules });
  await settle();
}

async function receive(changes: Partial<SseState> = {}): Promise<void> {
  act(() => {
    sources.latest.receiveState(systemState(changes));
  });
  await settle();
}

/** Follows a link. The browser reports the new hash a moment later. */
async function follow(link: HTMLElement): Promise<void> {
  fireEvent.click(link);
  await settle(10);
}

/** The text of each item, without its buttons. */
const items = () =>
  screen.queryAllByRole('listitem').map((item) =>
    within(item)
      .queryAllByRole('button')
      .reduce((text, button) => text.replace(button.textContent, ''), item.textContent),
  );
const card = (name: string) => screen.getByRole('listitem', { name });
/** Loads since the last call. */
function loads(): number {
  const count = listSchedules.mock.calls.length;
  listSchedules.mockClear();
  return count;
}

describe('the home screen', () => {
  const NEXT = strings.nextRun('יום ראשון 06:00', 20);

  it('shows the next run of each tap that has one', async () => {
    await open();
    await receive();
    expect(card('דשא').textContent).toContain(NEXT);
    expect(card('Roses').textContent).not.toContain('השקיה הבאה');
  });

  it('shows no next run while the system is off, since it would be skipped', async () => {
    await open();
    await receive({ active: false });
    expect(card('דשא').textContent).not.toContain(NEXT);
  });

  it('works without the schedules if they cannot be loaded', async () => {
    listSchedules.mockRejectedValue(new Error('No connection'));
    await open();
    await receive();
    expect(card('דשא').textContent).toContain(strings.tapClosed);
  });

  it("leads to the tap's page and back", async () => {
    await open();
    await receive();
    await follow(within(card('דשא')).getByRole('link', { name: strings.toSchedules }));
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('דשא');
    await follow(screen.getByRole('link', { name: strings.back }));
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(strings.appTitle);
    // The stream stays open when the screen changes.
    expect(sources.all.filter(({ closed }) => !closed)).toHaveLength(1);
  });
});

describe('the page of a tap', () => {
  it("shows the tap's own schedules by start time", async () => {
    listSchedules.mockResolvedValue([
      schedule({ id: 1, days: ['WED', 'SUN'] }), // Shown in the order of the week.
      schedule({ id: 2, startTime: '05:00', enabled: false, nextRunAt: null, durationSec: 60 }),
      schedule({ id: 3, tapId: 2 }),
      schedule({
        id: 4,
        startTime: '21:15',
        days: ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'],
        nextRunAt: '2026-12-17T19:15:00.000Z',
      }),
    ]);
    await open('#/taps/1');
    await receive();
    expect(items()).toEqual([
      strings.startAndDuration('05:00', 1) + 'א׳, ד׳' + strings.scheduleDisabled,
      strings.startAndDuration('06:00', 20) + 'א׳, ד׳' + strings.nextTime('יום ראשון 06:00'),
      strings.startAndDuration('21:15', 20) + strings.everyDay + strings.nextTime('היום 21:15'),
    ]);
  });

  it('also works while the device has never reported its taps', async () => {
    await open('#/taps/2');
    await receive({ online: false, taps: [] });
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Roses');
    expect(screen.getByRole('status').textContent).toBe(strings.deviceOffline);
    expect(screen.getByText(strings.noSchedules)).toBeDefined();
  });

  it('says that a tap does not exist', async () => {
    await open('#/taps/9');
    await receive();
    expect(screen.getByRole('alert').textContent).toBe(strings.errors.UNKNOWN_TAP);
  });

  it('says that it is loading, then that it failed, and can try again', async () => {
    listSchedules.mockRejectedValue(new Error('No connection'));
    await open('#/taps/1');
    await receive();
    expect(screen.getByText(strings.loading)).toBeDefined();
    await settle(60_000); // TanStack Query tries a few times first.
    expect(screen.getByRole('alert').textContent).toContain(strings.schedulesNotLoaded);
    listSchedules.mockResolvedValue([schedule()]);
    fireEvent.click(screen.getByRole('button', { name: strings.tryAgain }));
    await settle();
    expect(items()).toHaveLength(1);
  });

  it('keeps the last list if loading it again fails', async () => {
    await open('#/taps/1');
    await receive();
    listSchedules.mockRejectedValue(new Error('No connection'));
    await receive({ clockSynced: false });
    await settle(60_000);
    expect(items()).toHaveLength(1);
  });
});

describe('the schedules are loaded again', () => {
  beforeEach(async () => {
    await open();
    await receive();
    loads();
  });

  it('when a tap opens or closes, but not on a report without a change', async () => {
    await receive();
    expect(loads()).toBe(0);
    await receive({ taps: [{ tapId: 1, name: 'דשא', open: true }] });
    expect(loads()).toBe(1);
    await receive({
      taps: [{ tapId: 1, name: 'דשא', open: true, endsAt: '2026-12-17T17:00:00.000Z' }],
    });
    expect(loads()).toBe(0);
  });

  it('when the clock gets synced, which makes the next runs known', async () => {
    await receive({ clockSynced: false });
    loads();
    await receive();
    expect(loads()).toBe(1);
  });

  it('when the connection is back, not when it is lost', async () => {
    act(() => {
      sources.latest.fail();
    });
    await settle();
    expect(loads()).toBe(0);
    await settle(3_000);
    await receive();
    expect(loads()).toBe(1);
  });

  it('when the page is shown again', async () => {
    document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
    await settle();
    expect(loads()).toBe(1);
  });
});

it('loads the lists again on a screen change only if they are not fresh', async () => {
  const toTap = () => follow(within(card('דשא')).getByRole('link', { name: strings.toSchedules }));
  const toHome = () => follow(screen.getByRole('link', { name: strings.back }));
  await open();
  await receive();
  await toTap();
  loads();
  listTaps.mockClear();
  await toHome();
  await toTap();
  expect(loads()).toBe(0);
  expect(listTaps).not.toHaveBeenCalled();
  // Another phone may have changed the schedules, which SSE does not report.
  await settle(FRESH_MS);
  await toHome();
  expect(loads()).toBe(1);
});

it('loads the schedules again when a run starts, also if the tap does not open', async () => {
  const nextRunAt = '2026-12-17T17:00:00.000Z'; // In 30 minutes.
  listSchedules.mockResolvedValue([schedule({ nextRunAt })]);
  await open();
  await receive();
  loads();
  await settle(30 * 60_000 - 1);
  expect(loads()).toBe(0);
  listSchedules.mockResolvedValue([schedule()]);
  await settle(1);
  expect(loads()).toBe(1);
  await settle(PASSED_REFETCH_MS * 3); // The next one is on Sunday.
  expect(loads()).toBe(0);
});

it('does not ask all the time while the backend still reports a start that has passed', async () => {
  listSchedules.mockResolvedValue([schedule({ nextRunAt: '2026-12-17T16:29:58.000Z' })]);
  await open();
  await receive();
  loads();
  await settle(PASSED_REFETCH_MS * 3);
  expect(loads()).toBe(3);
});
