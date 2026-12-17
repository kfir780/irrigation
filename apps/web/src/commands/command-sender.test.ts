import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ApiError } from '../api/api-client.ts';
import type { LiveAction } from '../live/live-reducer.ts';
import { SYSTEM } from './command.ts';
import { CommandSender, CONFIRM_TIMEOUT_MS, type CommandApi } from './command-sender.ts';

const commandId = '0b6f9d2e-3c1a-4f5b-9e8d-7a6b5c4d3e2f';
const openTap = vi.fn<CommandApi['openTap']>();
const closeTap = vi.fn<CommandApi['closeTap']>();
const setActive = vi.fn<CommandApi['setActive']>();

let sender: CommandSender;
let actions: LiveAction[];
const dispatch = (action: LiveAction) => void actions.push(action);

beforeEach(() => {
  vi.useFakeTimers();
  openTap.mockReset().mockResolvedValue(commandId);
  closeTap.mockReset().mockResolvedValue(commandId);
  setActive.mockReset().mockResolvedValue(commandId);
  sender = new CommandSender({ openTap, closeTap, setActive });
  actions = [];
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it('sends an open once, and gives up if the ESP32 does not confirm it', async () => {
  await sender.send({ target: 2, action: 'open', durationSec: 300 }, dispatch);
  expect(openTap).toHaveBeenCalledExactlyOnceWith(2, 300);
  const sent = [
    { type: 'command-sent', target: 2, action: 'open', attempt: 1 },
    { type: 'command-accepted', target: 2, attempt: 1, commandId },
  ];
  expect(actions).toEqual(sent);
  vi.advanceTimersByTime(CONFIRM_TIMEOUT_MS - 1);
  expect(actions).toEqual(sent);
  vi.advanceTimersByTime(1);
  const failure = { kind: 'not-confirmed' };
  expect(actions.at(-1)).toEqual({ type: 'command-failed', target: 2, attempt: 1, failure });
  expect(openTap).toHaveBeenCalledOnce();
});

it('sends a close, and numbers every command', async () => {
  await sender.send({ target: 2, action: 'close' }, dispatch);
  await sender.send({ target: 3, action: 'close' }, dispatch);
  expect(closeTap.mock.calls).toEqual([[2], [3]]);
  expect(actions[0]).toMatchObject({ type: 'command-sent', action: 'close', attempt: 1 });
  expect(actions[2]).toMatchObject({ type: 'command-sent', action: 'close', attempt: 2 });
});

it('turns the system on and off', async () => {
  await sender.send({ target: SYSTEM, action: 'activate' }, dispatch);
  await sender.send({ target: SYSTEM, action: 'deactivate' }, dispatch);
  expect(setActive.mock.calls).toEqual([[true], [false]]);
  expect(actions[0]).toMatchObject({ type: 'command-sent', target: SYSTEM, action: 'activate' });
});

it.each([
  [new ApiError('DEVICE_OFFLINE', 'offline'), { kind: 'error', code: 'DEVICE_OFFLINE' }],
  [new TypeError('Failed to fetch'), { kind: 'no-answer' }],
])('reports the failure %s', async (error, failure) => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  closeTap.mockRejectedValue(error);
  await sender.send({ target: 2, action: 'close' }, dispatch);
  expect(actions.at(-1)).toEqual({ type: 'command-failed', target: 2, attempt: 1, failure });
  expect(vi.getTimerCount()).toBe(0);
});
