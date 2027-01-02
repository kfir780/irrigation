import { SSE_EVENTS, type SseState, type SseTapState } from '@irrigation/contract';
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from './api/api-client.ts';
import { CONFIRM_TIMEOUT_MS, type CommandApi } from './commands/command-sender.ts';
import { FakeLiveSources } from './testing/fake-live-source.ts';
import { renderApp, settle } from './testing/render-app.ts';
import { systemState } from './testing/states.ts';
import { strings } from './text/strings.ts';
import type { AppUpdater } from './update/app-updater.ts';

const NOW = new Date('2026-12-17T16:30:00Z');

const commandId = '0b6f9d2e-3c1a-4f5b-9e8d-7a6b5c4d3e2f';
const openTap = vi.fn<CommandApi['openTap']>();
const closeTap = vi.fn<CommandApi['closeTap']>();
const setActive = vi.fn<CommandApi['setActive']>();

let sources: FakeLiveSources;

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  sources = new FakeLiveSources();
  openTap.mockReset().mockResolvedValue(commandId);
  closeTap.mockReset().mockResolvedValue(commandId);
  setActive.mockReset().mockResolvedValue(commandId);
  renderApp(sources, { openTap, closeTap, setActive }, {});
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function receiveTap(tap: Partial<SseTapState>, online = true): void {
  act(() => {
    sources.latest.receiveState(
      systemState({ online, taps: [{ tapId: 1, name: 'דשא', open: true, ...tap }] }),
    );
  });
}

function receive(changes: Partial<SseState> = {}): void {
  act(() => {
    sources.latest.receiveState(systemState(changes));
  });
}

/** The text of each card, without its button and link. */
const cardTexts = () =>
  screen.queryAllByRole('listitem').map((card) => {
    const controls = [
      ...within(card).queryAllByRole('button'),
      ...within(card).queryAllByRole('link'),
    ];
    return controls.reduce((text, one) => text.replace(one.textContent, ''), card.textContent);
  });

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

/** Clicks, and lets the answer of the API arrive. */
const click = (element: HTMLElement) =>
  act(async () => {
    fireEvent.click(element);
    await Promise.resolve();
  });

/** Sheets and dialogs slide away; until then they cover the rest of the page. */
const finishAnimations = () => {
  act(() => {
    vi.advanceTimersByTime(1_000);
  });
};

describe('the switch of the system', () => {
  const systemSwitch = () => screen.getByRole<HTMLInputElement>('switch', { name: strings.system });
  /** Whether it is on, whether it can be used, and the text next to it. */
  const shown = () => {
    const { checked, disabled } = systemSwitch();
    const text = document.getElementById(systemSwitch().getAttribute('aria-describedby') ?? '');
    return { on: checked, enabled: !disabled, text: text?.textContent };
  };
  const dialogButton = (name: string) =>
    within(screen.getByRole('dialog', { name: strings.deactivateTitle })).getByRole('button', {
      name,
    });
  const ON = { on: true, enabled: true, text: strings.systemOn };
  const OFF = { on: false, enabled: true, text: strings.systemOff };

  it('turns the system off after a confirmation, once the ESP32 reports it', async () => {
    receive();
    expect(shown()).toEqual(ON);
    await click(systemSwitch());
    expect(setActive).not.toHaveBeenCalled();
    await click(dialogButton(strings.deactivate));
    finishAnimations();
    expect(setActive).toHaveBeenCalledExactlyOnceWith(false);
    expect(shown()).toEqual({ on: true, enabled: false, text: strings.systemDeactivating });
    receive({ active: false });
    expect(shown()).toEqual(OFF);
  });

  it('stays on if the user cancels', async () => {
    receive();
    await click(systemSwitch());
    await click(dialogButton(strings.cancel));
    finishAnimations();
    expect(setActive).not.toHaveBeenCalled();
    expect(shown()).toEqual(ON);
  });

  it('turns the system on without asking', async () => {
    receive({ active: false });
    await click(systemSwitch());
    expect(setActive).toHaveBeenCalledExactlyOnceWith(true);
    expect(shown()).toEqual({ on: false, enabled: false, text: strings.systemActivating });
    receive();
    expect(shown()).toEqual(ON);
  });

  it('cannot be used while the device is offline, also not from an open dialog', async () => {
    receive();
    await click(systemSwitch());
    receive({ online: false });
    const confirm = dialogButton(strings.deactivate);
    expect((confirm as HTMLButtonElement).disabled).toBe(true);
    await click(dialogButton(strings.cancel));
    finishAnimations();
    expect(shown()).toEqual({ ...ON, enabled: false });
  });

  it('says why it failed, and can be used again', async () => {
    setActive.mockRejectedValue(new ApiError('DEVICE_OFFLINE', 'offline'));
    receive({ active: false });
    await click(systemSwitch());
    expect(screen.getByRole('alert').textContent).toBe(
      `${strings.failed.activate} ${strings.errors.DEVICE_OFFLINE}`,
    );
    expect(shown()).toEqual(OFF);
    await click(screen.getByRole('button', { name: strings.hide }));
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('the button of a tap', () => {
  const card = (name = 'דשא') => screen.getByRole('listitem', { name });
  const button = (name: string) => within(card()).getByRole<HTMLButtonElement>('button', { name });
  /** The only button on the card besides the pencil: its text, and whether it can be used. */
  const mainButton = () => {
    const buttons = within(card()).getAllByRole<HTMLButtonElement>('button');
    const pencil = button(strings.rename);
    return buttons
      .filter((one) => one !== pencil)
      .map(({ textContent, disabled }) => [textContent, !disabled]);
  };
  const water = async () => {
    await click(button(strings.water));
    await click(screen.getByRole('button', { name: strings.startWatering }));
    finishAnimations();
  };

  it('waters, and shows the tap as open only once the ESP32 reports it', async () => {
    receive();
    await water();
    expect(openTap).toHaveBeenCalledExactlyOnceWith(1, 600);
    expect(mainButton()).toEqual([[strings.tapOpening, false]]);
    expect(card().textContent).toContain(strings.tapClosed);
    receiveTap({ source: 'manual', endsAt: '2026-12-17T16:40:00.000Z' });
    expect(mainButton()).toEqual([[strings.stop, true]]);
    expect(card().textContent).toContain(strings.wateringUntil('18:40', 10));
  });

  it('stops, and shows the tap as closed only once the ESP32 reports it', async () => {
    receiveTap({ source: 'schedule' });
    await click(button(strings.stop));
    expect(closeTap).toHaveBeenCalledExactlyOnceWith(1);
    expect(mainButton()).toEqual([[strings.tapClosing, false]]);
    receive();
    expect(mainButton()).toEqual([[strings.water, true]]);
  });

  it('cannot be used while the device is offline or the connection is lost', () => {
    receive({ online: false });
    expect(mainButton()).toEqual([[strings.water, false]]);
    receiveTap({}, false);
    expect(mainButton()).toEqual([[strings.stop, false]]);
    receive();
    expect(mainButton()).toEqual([[strings.water, true]]);
    act(() => {
      sources.latest.fail();
    });
    expect(mainButton()).toEqual([[strings.water, false]]);
  });

  it('still stops, but does not water, while the system is off', () => {
    receive({ active: false });
    expect(mainButton()).toEqual([[strings.water, false]]);
    receive({ active: false, taps: [{ tapId: 1, name: 'דשא', open: true }] });
    expect(mainButton()).toEqual([[strings.stop, true]]);
  });

  it('says why the backend refused, until the user hides it', async () => {
    openTap.mockRejectedValue(new ApiError('TAP_STATE_UNKNOWN', 'unknown'));
    receive();
    await water();
    const alert = within(card()).getByRole('alert');
    expect(alert.textContent).toBe(`${strings.failed.open} ${strings.errors.TAP_STATE_UNKNOWN}`);
    expect(button(strings.water).disabled).toBe(false);
    await click(button(strings.hide));
    expect(within(card()).queryByRole('alert')).toBeNull();
  });

  it('says why the ESP32 rejected the command', async () => {
    receive();
    await water();
    act(() => {
      const rejection = { commandId, tapId: 1, reason: 'DURATION_TOO_LONG' };
      sources.latest.receive(SSE_EVENTS.commandRejected, JSON.stringify(rejection));
    });
    expect(within(card()).getByRole('alert').textContent).toContain(
      strings.rejections.DURATION_TOO_LONG,
    );
  });

  it('says that a stop was not confirmed, and lets the user try again', async () => {
    receiveTap({ source: 'manual' });
    await click(button(strings.stop));
    act(() => {
      vi.advanceTimersByTime(CONFIRM_TIMEOUT_MS);
    });
    expect(within(card()).getByRole('alert').textContent).toBe(
      `${strings.mayHaveFailed.close} ${strings.notConfirmed}`,
    );
    await click(button(strings.stop));
    expect(closeTap).toHaveBeenCalledTimes(2);
    expect(within(card()).queryByRole('alert')).toBeNull();
  });

  describe('when the user leaves the app right after sending, and returns', () => {
    const show = (visibility: DocumentVisibilityState) => {
      act(() => {
        vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(visibility);
        document.dispatchEvent(new Event('visibilitychange'));
      });
    };
    const noAlert = () => {
      expect(screen.queryByRole('alert')).toBeNull();
    };

    it('keeps the command, and sends it only once', async () => {
      receive();
      await water();
      show('hidden');
      show('visible');
      expect(sources.all.filter(({ closed }) => !closed)).toHaveLength(1);
      expect(mainButton()).toEqual([[strings.tapOpening, false]]);
      receive(); // The new stream starts with the current state: not open yet.
      expect(mainButton()).toEqual([[strings.tapOpening, false]]);
      receiveTap({ source: 'manual' });
      expect(mainButton()).toEqual([[strings.stop, true]]);
      await settle(CONFIRM_TIMEOUT_MS);
      noAlert();
      expect(openTap).toHaveBeenCalledOnce();
    });

    it('keeps the command if the backend answers only after the return', async () => {
      let answer: (id: string) => void = () => undefined;
      openTap.mockReturnValue(new Promise((resolve) => (answer = resolve)));
      receive();
      await water();
      show('hidden');
      show('visible');
      receive();
      answer(commandId);
      await settle();
      expect(mainButton()).toEqual([[strings.tapOpening, false]]);
      receiveTap({ source: 'manual' });
      await settle(CONFIRM_TIMEOUT_MS);
      noAlert();
    });

    it('does not say that it failed if it worked meanwhile, also after a long time', async () => {
      receive();
      await water();
      show('hidden');
      await settle(CONFIRM_TIMEOUT_MS); // The open tap was never reported on the old stream.
      show('visible');
      noAlert();
      receiveTap({ source: 'manual' });
      noAlert();
      expect(mainButton()).toEqual([[strings.stop, true]]);
    });

    it('does not say that it failed if only the answer got lost', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      let lose: (error: Error) => void = () => undefined;
      openTap.mockReturnValue(new Promise((_resolve, reject) => (lose = reject)));
      receive();
      await water();
      show('hidden');
      show('visible');
      lose(new TypeError('Load failed'));
      await settle();
      noAlert();
      receiveTap({ source: 'manual' });
      noAlert();
    });

    it('says that it may have failed if the tap is still closed', async () => {
      receive();
      await water();
      show('hidden');
      await settle(CONFIRM_TIMEOUT_MS);
      show('visible');
      noAlert();
      receive();
      expect(within(card()).getByRole('alert').textContent).toBe(
        `${strings.mayHaveFailed.open} ${strings.notConfirmed}`,
      );
      expect(openTap).toHaveBeenCalledOnce();
    });
  });
});

describe('looking for a new version', () => {
  const stop = vi.fn();
  const watch = vi.fn<AppUpdater['watch']>(() => stop);
  const isWaiting = () => watch.mock.lastCall?.[0]();

  beforeEach(() => {
    cleanup();
    watch.mockClear();
    stop.mockClear();
    renderApp(sources, { openTap, closeTap, setActive }, {}, { watch });
  });

  it('happens each time the connection is live again, and stops when it is lost', () => {
    expect(watch).not.toHaveBeenCalled();
    receive();
    receive({ active: false });
    expect(watch).toHaveBeenCalledOnce();
    act(() => {
      sources.latest.fail();
    });
    expect(stop).toHaveBeenCalledOnce();
    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    receive();
    expect(watch).toHaveBeenCalledTimes(2);
  });

  it('waits for a command until its result is there', async () => {
    receiveTap({ source: 'manual' });
    expect(isWaiting()).toBe(false);
    await click(screen.getByRole('button', { name: strings.stop }));
    expect(isWaiting()).toBe(true);
    receive();
    expect(isWaiting()).toBe(false);
  });
});
