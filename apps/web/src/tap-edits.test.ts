import type { ScheduleResponse, SseState, Tap } from '@irrigation/contract';
import { act, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from './api/api-client.ts';
import type { QueryApi } from './queries/query-api.ts';
import { FakeLiveSources } from './testing/fake-live-source.ts';
import { renderApp, settle } from './testing/render-app.ts';
import { schedule } from './testing/schedules.ts';
import { systemState } from './testing/states.ts';
import { strings } from './text/strings.ts';

const NOW = new Date('2026-12-17T16:30:00Z');

const listTaps = vi.fn<QueryApi['listTaps']>();
const listSchedules = vi.fn<QueryApi['listSchedules']>();
const renameTap = vi.fn<QueryApi['renameTap']>();
const setScheduleEnabled = vi.fn<QueryApi['setScheduleEnabled']>();
const noCommand = () => Promise.reject(new Error('No commands in these tests'));

// What the fake backend has saved.
let taps: Tap[];
let schedules: ScheduleResponse[];
let sources: FakeLiveSources;

async function receive(changes: Partial<SseState> = {}): Promise<void> {
  act(() => {
    sources.latest.receiveState(systemState(changes));
  });
  await settle();
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  taps = [{ id: 1, name: 'דשא' }];
  schedules = [schedule({ id: 1 }), schedule({ id: 2, startTime: '20:00' })];
  listTaps.mockReset().mockImplementation(() => Promise.resolve(taps));
  listSchedules.mockReset().mockImplementation(() => Promise.resolve(schedules));
  renameTap.mockReset();
  setScheduleEnabled.mockReset();
});
afterEach(() => {
  window.location.hash = '';
  vi.restoreAllMocks();
  vi.useRealTimers();
});

async function open(hash: string): Promise<void> {
  sources = new FakeLiveSources();
  window.location.hash = hash;
  renderApp(
    sources,
    { openTap: noCommand, closeTap: noCommand, setActive: noCommand },
    { listTaps, listSchedules, renameTap, setScheduleEnabled },
  );
  await settle();
  await receive();
  listTaps.mockClear();
  listSchedules.mockClear();
}

describe('renaming a tap', () => {
  beforeEach(() => open('#/'));

  const card = (name: string) => screen.getByRole('listitem', { name });
  const dialog = () => screen.queryByRole('dialog');
  const field = () => screen.getByRole<HTMLInputElement>('textbox', { name: strings.tapName });
  const saveButton = () => screen.getByRole<HTMLButtonElement>('button', { name: strings.save });

  function openForm(): void {
    fireEvent.click(within(card('דשא')).getByRole('button', { name: strings.rename }));
  }
  function type(value: string): void {
    fireEvent.change(field(), { target: { value } });
  }

  it('says what the pencil does when the mouse is on it', async () => {
    fireEvent.mouseOver(within(card('דשא')).getByRole('button', { name: strings.rename }));
    await settle(1_000);
    expect(screen.getByRole('tooltip').textContent).toBe(strings.rename);
  });

  it('saves the trimmed name, then closes and shows it', async () => {
    renameTap.mockImplementation((id, name) => {
      taps = [{ id, name }];
      return Promise.resolve({ id, name });
    });
    openForm();
    expect(field().value).toBe('דשא');
    type('  דשא אחורי ');
    fireEvent.click(saveButton());
    await settle(1_000);
    expect(renameTap).toHaveBeenCalledExactlyOnceWith(1, 'דשא אחורי');
    expect(dialog()).toBeNull();
    await receive({
      taps: systemState().taps.map((tap) =>
        tap.tapId === 1 ? { ...tap, name: 'דשא אחורי' } : tap,
      ),
    });
    expect(card('דשא אחורי')).toBeDefined();
    expect(card('Roses')).toBeDefined();
    // The answer and SSE have the new name, so there is nothing to load.
    expect(listTaps).not.toHaveBeenCalled();
    expect(listSchedules).not.toHaveBeenCalled();
  });

  it.each(['', '   ', 'א'.repeat(51)])('does not save %j', (name) => {
    openForm();
    type(name);
    expect(saveButton().disabled).toBe(true);
    const form = field().closest('form');
    if (form) fireEvent.submit(form); // The Enter key.
    expect(renameTap).not.toHaveBeenCalled();
  });

  it('saves nothing on cancel, and starts with the current name the next time', async () => {
    openForm();
    type('אחר');
    fireEvent.click(screen.getByRole('button', { name: strings.cancel }));
    await settle(1_000);
    expect(dialog()).toBeNull();
    openForm();
    expect(field().value).toBe('דשא');
    expect(renameTap).not.toHaveBeenCalled();
  });

  it('also works while the ESP32 is offline', async () => {
    await receive({ online: false });
    openForm();
    expect(dialog()).not.toBeNull();
  });

  it('stays open with the typed name if it fails, and can try again', async () => {
    renameTap.mockRejectedValueOnce(new ApiError('INTERNAL_ERROR', 'Oops'));
    openForm();
    type('אחר');
    fireEvent.click(saveButton());
    await settle();
    expect(screen.getByRole('alert').textContent).toBe(
      `${strings.notSaved} ${strings.errors.INTERNAL_ERROR}`,
    );
    expect(field().value).toBe('אחר');
    renameTap.mockResolvedValueOnce({ id: 1, name: 'אחר' });
    fireEvent.click(saveButton());
    await settle(1_000);
    expect(dialog()).toBeNull();
  });
});

describe('switching a schedule on or off', () => {
  beforeEach(() => open('#/taps/1'));

  const card = (index: number) => {
    const item = screen.getAllByRole('listitem')[index];
    if (!item) throw new Error(`No schedule ${String(index)}`);
    return item;
  };
  const toggle = (index = 0) => within(card(index)).getByRole<HTMLInputElement>('switch');
  const OFF = schedule({ enabled: false, nextRunAt: null });

  it('moves the switch only once the change is saved', async () => {
    let answer: (saved: ScheduleResponse) => void = () => undefined;
    setScheduleEnabled.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    fireEvent.click(toggle());
    await settle();
    expect(setScheduleEnabled).toHaveBeenCalledExactlyOnceWith(1, 1, false);
    expect([toggle().checked, toggle().disabled]).toEqual([true, true]);
    expect(toggle(1).disabled).toBe(false);
    schedules = schedules.map((one) => (one.id === 1 ? OFF : one));
    answer(OFF);
    await settle();
    expect([toggle().checked, toggle().disabled]).toEqual([false, false]);
    expect(card(0).textContent).toContain(strings.scheduleDisabled);
    expect(toggle(1).checked).toBe(true);
    expect(listSchedules).not.toHaveBeenCalled(); // The answer has the next run too.
  });

  it('switches one on', async () => {
    schedules = [OFF];
    await receive({ clockSynced: false }); // Loads the list again.
    await receive();
    setScheduleEnabled.mockImplementation(() => {
      schedules = [schedule()];
      return Promise.resolve(schedule());
    });
    fireEvent.click(toggle());
    await settle();
    expect(setScheduleEnabled).toHaveBeenCalledExactlyOnceWith(1, 1, true);
    expect(toggle().checked).toBe(true);
    expect(card(0).textContent).toContain(strings.nextTime('יום ראשון 06:00'));
  });

  it('is not undone by a load that started before it was saved', async () => {
    let oldAnswer: (list: ScheduleResponse[]) => void = () => undefined;
    listSchedules.mockReturnValueOnce(
      new Promise((resolve) => {
        oldAnswer = resolve;
      }),
    );
    const before = schedules;
    await receive({ taps: [{ tapId: 1, name: 'דשא', open: true }] }); // Starts the load.
    setScheduleEnabled.mockImplementation(() => {
      schedules = [OFF];
      return Promise.resolve(OFF);
    });
    fireEvent.click(toggle());
    await settle();
    oldAnswer(before);
    await settle();
    expect(toggle().checked).toBe(false);
  });

  it('says why it was refused, until the user hides it', async () => {
    setScheduleEnabled.mockRejectedValue(new ApiError('CLOCK_NOT_SYNCED', 'No clock'));
    fireEvent.click(toggle());
    await settle();
    expect(toggle().checked).toBe(true);
    expect(within(card(0)).getByRole('alert').textContent).toBe(
      `${strings.notSaved} ${strings.errors.CLOCK_NOT_SYNCED}`,
    );
    fireEvent.click(screen.getByRole('button', { name: strings.hide }));
    await settle();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('shows what is really saved if no answer came', async () => {
    setScheduleEnabled.mockImplementation(() => {
      schedules = [OFF]; // It arrived, only the answer was lost.
      return Promise.reject(new TypeError('Failed to fetch'));
    });
    fireEvent.click(toggle());
    await settle();
    expect(setScheduleEnabled).toHaveBeenCalledOnce();
    expect(screen.getByRole('alert').textContent).toBe(
      `${strings.mayNotBeSaved} ${strings.noAnswer}`,
    );
    expect(toggle().checked).toBe(false);
  });

  it('also saves while the phone has no internet, since the Pi is on the home network', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    window.dispatchEvent(new Event('offline'));
    setScheduleEnabled.mockResolvedValue(OFF);
    fireEvent.click(toggle());
    await settle();
    window.dispatchEvent(new Event('online'));
    expect(setScheduleEnabled).toHaveBeenCalledOnce();
  });

  it('cannot be used while the clock is not synced, but can while the ESP32 is offline', async () => {
    await receive({ clockSynced: false });
    expect(toggle().disabled).toBe(true);
    await receive({ online: false });
    expect(toggle().disabled).toBe(false);
  });
});
