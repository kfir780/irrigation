import { SSE_EVENTS, type SseState, type SseTapState } from '@irrigation/contract';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from './api/api-client.ts';
import { App } from './App.tsx';
import { CommandSender, CONFIRM_TIMEOUT_MS, type CommandApi } from './commands/command-sender.ts';
import { LiveConnection } from './live/live-connection.ts';
import { FakeLiveSources } from './testing/fake-live-source.ts';
import { systemState } from './testing/states.ts';
import { strings } from './text/strings.ts';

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
  render(
    <App
      connection={new LiveConnection(sources.open)}
      sender={new CommandSender({ openTap, closeTap, setActive })}
    />,
    { wrapper: StrictMode },
  );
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

function receive(changes: Partial<SseState> = {}): void {
  act(() => {
    sources.latest.receiveState(systemState(changes));
  });
}

/** The text of each card, without its button. */
const cardTexts = () =>
  screen.queryAllByRole('listitem').map((card) => {
    const buttons = within(card).queryAllByRole('button');
    return buttons.reduce((text, button) => text.replace(button.textContent, ''), card.textContent);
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
  /** The only button on the card: its text, and whether it can be used. */
  const onlyButton = () => {
    const buttons = within(card()).getAllByRole<HTMLButtonElement>('button');
    return buttons.map(({ textContent, disabled }) => [textContent, !disabled]);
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
    expect(onlyButton()).toEqual([[strings.tapOpening, false]]);
    expect(card().textContent).toContain(strings.tapClosed);
    receiveTap({ source: 'manual', endsAt: '2026-12-17T16:40:00.000Z' });
    expect(onlyButton()).toEqual([[strings.stop, true]]);
    expect(card().textContent).toContain(strings.wateringUntil('18:40', 10));
  });

  it('stops, and shows the tap as closed only once the ESP32 reports it', async () => {
    receiveTap({ source: 'schedule' });
    await click(button(strings.stop));
    expect(closeTap).toHaveBeenCalledExactlyOnceWith(1);
    expect(onlyButton()).toEqual([[strings.tapClosing, false]]);
    receive();
    expect(onlyButton()).toEqual([[strings.water, true]]);
  });

  it('cannot be used while the device is offline or the connection is lost', () => {
    receive({ online: false });
    expect(onlyButton()).toEqual([[strings.water, false]]);
    receiveTap({}, false);
    expect(onlyButton()).toEqual([[strings.stop, false]]);
    receive();
    expect(onlyButton()).toEqual([[strings.water, true]]);
    act(() => {
      sources.latest.fail();
    });
    expect(onlyButton()).toEqual([[strings.water, false]]);
  });

  it('still stops, but does not water, while the system is off', () => {
    receive({ active: false });
    expect(onlyButton()).toEqual([[strings.water, false]]);
    receive({ active: false, taps: [{ tapId: 1, name: 'דשא', open: true }] });
    expect(onlyButton()).toEqual([[strings.stop, true]]);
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
});
