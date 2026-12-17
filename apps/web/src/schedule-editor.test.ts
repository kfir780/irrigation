import type { ScheduleResponse, SseState } from '@irrigation/contract';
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

const listSchedules = vi.fn<QueryApi['listSchedules']>();
const createSchedule = vi.fn<QueryApi['createSchedule']>();
const replaceSchedule = vi.fn<QueryApi['replaceSchedule']>();
const deleteSchedule = vi.fn<QueryApi['deleteSchedule']>();
const noCommand = () => Promise.reject(new Error('No commands in these tests'));

/** What the fake backend has saved. */
let saved: ScheduleResponse[];
let sources: FakeLiveSources;

async function receive(changes: Partial<SseState> = {}): Promise<void> {
  act(() => {
    sources.latest.receiveState(systemState(changes));
  });
  await settle();
}

beforeEach(async () => {
  vi.useFakeTimers({ now: NOW });
  // Tap 1: Sunday and Wednesday 06:00 to 06:20, and Friday 20:00 to 20:20. Tap 2: Monday.
  saved = [
    schedule({ id: 1 }),
    schedule({ id: 2, days: ['FRI'], startTime: '20:00', enabled: false, nextRunAt: null }),
    schedule({ id: 3, tapId: 2, days: ['MON'] }),
  ];
  listSchedules.mockReset().mockImplementation(() => Promise.resolve(saved));
  createSchedule.mockReset().mockImplementation((tapId, input) => {
    const created = schedule({ ...input, tapId, id: 9 });
    saved = [...saved, created];
    return Promise.resolve(created);
  });
  replaceSchedule.mockReset().mockImplementation((tapId, id, input) => {
    const replaced = schedule({ ...input, tapId, id });
    saved = saved.map((one) => (one.id === id ? replaced : one));
    return Promise.resolve(replaced);
  });
  deleteSchedule.mockReset().mockImplementation((_tapId, id) => {
    saved = saved.filter((one) => one.id !== id);
    return Promise.resolve();
  });
  sources = new FakeLiveSources();
  window.location.hash = '#/taps/1';
  renderApp(
    sources,
    { openTap: noCommand, closeTap: noCommand, setActive: noCommand },
    {
      listTaps: () => Promise.resolve([{ id: 1, name: 'דשא' }]),
      listSchedules,
      createSchedule,
      replaceSchedule,
      deleteSchedule,
    },
  );
  await settle();
  await receive();
  listSchedules.mockClear();
});
afterEach(() => {
  window.location.hash = '';
  vi.useRealTimers();
});

const items = () => screen.queryAllByRole('listitem');
const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });
const dialog = () => screen.queryByRole('dialog');
const select = (name: string) => screen.getByRole<HTMLSelectElement>('combobox', { name });
const chosenTime = () => `${select(strings.hour).value}:${select(strings.minute).value}`;

function click(name: string): void {
  fireEvent.click(button(name));
}
/** A button of the schedule at this place in the list. */
function clickOnCard(index: number, name: string): void {
  const item = items()[index];
  if (!item) throw new Error(`No schedule ${String(index)}`);
  fireEvent.click(within(item).getByRole('button', { name }));
}
function clickDay(shortName: string): void {
  click(strings.dayName(shortName));
}
function chosenDays(): string[] {
  const days = within(screen.getByRole('group', { name: strings.chooseDays }));
  return days.getAllByRole('button', { pressed: true }).map(({ textContent }) => textContent);
}
function setTime(value: string): void {
  const [hour, minute] = value.split(':');
  fireEvent.change(select(strings.hour), { target: { value: hour } });
  fireEvent.change(select(strings.minute), { target: { value: minute } });
}
function setMinutes(value: string): void {
  const input = screen.getByRole('textbox', { name: strings.minutes });
  fireEvent.change(input, { target: { value } });
}

describe('adding a schedule', () => {
  beforeEach(() => {
    click(strings.addSchedule);
  });

  it('saves it, closes and shows it, without loading the list again', async () => {
    clickDay('ג׳');
    clickDay('ב׳');
    setTime('07:30');
    setMinutes('25');
    click(strings.save);
    await settle();
    expect(screen.queryByText(/^חופף/)).toBeNull(); // It does not overlap itself.
    await settle(1_000);
    expect(createSchedule).toHaveBeenCalledExactlyOnceWith(1, {
      days: ['MON', 'TUE'],
      startTime: '07:30',
      durationSec: 25 * 60,
      enabled: true,
    });
    expect(dialog()).toBeNull();
    expect(items()).toHaveLength(3);
    expect(items()[1]?.textContent).toContain(strings.startAndDuration('07:30', 25) + 'ב׳, ג׳');
    expect(listSchedules).not.toHaveBeenCalled();
  });

  it('can choose all days at once', () => {
    click(strings.chooseAllDays);
    expect(chosenDays()).toHaveLength(7);
  });

  it('asks for the time in 24 hours', () => {
    const choices = (name: string) => [...select(name).options].map(({ value }) => value);
    expect(choices(strings.hour)).toHaveLength(24);
    expect(choices(strings.hour).at(-1)).toBe('23');
    expect(choices(strings.minute)).toHaveLength(60);
    expect(choices(strings.minute).at(-1)).toBe('59');
  });

  it('cannot be saved without a day or a valid duration', () => {
    const saveIsDisabled = () => button(strings.save).disabled;
    expect(saveIsDisabled()).toBe(true); // No day yet.
    clickDay('ב׳');
    expect(saveIsDisabled()).toBe(false);
    for (const minutes of ['', '0', '1.5', '181', 'x']) {
      setMinutes(minutes);
      expect(saveIsDisabled()).toBe(true);
    }
    setMinutes('180');
    expect(saveIsDisabled()).toBe(false);
  });

  it('says which schedule of the tap it overlaps, also if that one is disabled', () => {
    const friday = strings.overlaps(strings.startAndDuration('20:00', 20), 'ו׳');
    clickDay('ו׳');
    setTime('19:55');
    expect(screen.getByRole('alert').textContent).toBe(friday);
    expect(button(strings.save).disabled).toBe(true);
    setMinutes('5'); // Ends when the other one starts.
    expect(screen.queryByRole('alert')).toBeNull();
    expect(button(strings.save).disabled).toBe(false);
  });

  it('does not compare with the schedules of another tap', () => {
    clickDay('ב׳');
    expect(chosenTime()).toBe('06:00');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('shows an overlap with a schedule that was just added on another phone', async () => {
    clickDay('ב׳');
    saved = [...saved, schedule({ id: 8, days: ['MON'] })];
    createSchedule.mockRejectedValue(new ApiError('SCHEDULE_OVERLAP', 'Overlaps'));
    click(strings.save);
    await settle();
    expect(screen.getAllByRole('alert').map(({ textContent }) => textContent)).toEqual([
      strings.overlaps(strings.startAndDuration('06:00', 20), 'ב׳'),
      `${strings.notSaved} ${strings.errors.SCHEDULE_OVERLAP}`,
    ]);
    expect(chosenDays()).toEqual(['ב׳']);
  });

  it('cannot be saved twice if it arrived but the answer was lost', async () => {
    clickDay('ב׳');
    createSchedule.mockImplementation((tapId, input) => {
      saved = [...saved, schedule({ ...input, tapId, id: 9 })];
      return Promise.reject(new TypeError('Failed to fetch'));
    });
    click(strings.save);
    await settle();
    expect(dialog()?.textContent).toContain(strings.mayNotBeSaved);
    expect(button(strings.save).disabled).toBe(true);
  });

  it('saves nothing on cancel', async () => {
    clickDay('ב׳');
    click(strings.cancel);
    await settle(1_000);
    expect(dialog()).toBeNull();
    expect(createSchedule).not.toHaveBeenCalled();
  });
});

describe('editing a schedule', () => {
  it('starts with its values and keeps it disabled', async () => {
    clickOnCard(1, strings.edit);
    expect(chosenDays()).toEqual(['ו׳']);
    expect(chosenTime()).toBe('20:00');
    expect(screen.queryByRole('alert')).toBeNull(); // It does not overlap itself.
    setTime('20:10');
    click(strings.save);
    await settle(1_000);
    expect(replaceSchedule).toHaveBeenCalledExactlyOnceWith(1, 2, {
      days: ['FRI'],
      startTime: '20:10',
      durationSec: 20 * 60,
      enabled: false,
    });
    expect(dialog()).toBeNull();
    expect(items()[1]?.textContent).toContain(strings.startAndDuration('20:10', 20));
  });

  it('checks the overlap with the others', () => {
    clickOnCard(1, strings.edit);
    clickDay('א׳');
    setTime('06:10');
    expect(screen.getByRole('alert').textContent).toBe(
      strings.overlaps(strings.startAndDuration('06:00', 20), 'א׳, ד׳'),
    );
  });
});

describe('deleting a schedule', () => {
  it('asks first', async () => {
    clickOnCard(0, strings.delete);
    expect(dialog()?.textContent).toContain(strings.startAndDuration('06:00', 20));
    click(strings.cancel);
    await settle(1_000);
    expect(deleteSchedule).not.toHaveBeenCalled();
    expect(items()).toHaveLength(2);
  });

  it('removes it, without loading the list again', async () => {
    clickOnCard(0, strings.delete);
    click(strings.delete);
    await settle(1_000);
    expect(deleteSchedule).toHaveBeenCalledExactlyOnceWith(1, 1);
    expect(dialog()).toBeNull();
    expect(items()).toHaveLength(1);
    expect(listSchedules).not.toHaveBeenCalled();
    expect(button(strings.addSchedule).disabled).toBe(false); // The page is usable again.
  });

  it('says why it failed and keeps it', async () => {
    deleteSchedule.mockRejectedValue(new ApiError('CLOCK_NOT_SYNCED', 'No clock'));
    clickOnCard(0, strings.delete);
    click(strings.delete);
    await settle();
    expect(screen.getByRole('alert').textContent).toBe(
      `${strings.notSaved} ${strings.errors.CLOCK_NOT_SYNCED}`,
    );
    click(strings.cancel);
    await settle(1_000);
    expect(items()).toHaveLength(2);
  });

  it('removes it if another phone already deleted it', async () => {
    clickOnCard(0, strings.delete);
    saved = saved.filter(({ id }) => id !== 1);
    deleteSchedule.mockRejectedValue(new ApiError('SCHEDULE_NOT_FOUND', 'Gone'));
    click(strings.delete);
    await settle(1_000);
    expect(dialog()).toBeNull();
    expect(items()).toHaveLength(1);
  });
});

it('allows no change while the clock is not synced', async () => {
  await receive({ clockSynced: false });
  const names = [strings.addSchedule, strings.edit, strings.delete];
  const buttons = names.flatMap((name) =>
    screen.getAllByRole<HTMLButtonElement>('button', { name }),
  );
  expect(buttons.map(({ disabled }) => disabled)).toEqual([true, true, true, true, true]);
});
