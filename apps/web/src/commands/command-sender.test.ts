import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ApiError } from '../api/api-client.ts';
import type { LiveAction } from '../live/live-reducer.ts';
import { CommandSender, CONFIRM_TIMEOUT_MS, type CommandApi } from './command-sender.ts';

const commandId = '0b6f9d2e-3c1a-4f5b-9e8d-7a6b5c4d3e2f';
const openTap = vi.fn<CommandApi['openTap']>();
const closeTap = vi.fn<CommandApi['closeTap']>();

let sender: CommandSender;
let actions: LiveAction[];
const dispatch = (action: LiveAction) => void actions.push(action);

beforeEach(() => {
  vi.useFakeTimers();
  openTap.mockReset().mockResolvedValue(commandId);
  closeTap.mockReset().mockResolvedValue(commandId);
  sender = new CommandSender({ openTap, closeTap });
  actions = [];
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it('sends an open once, and gives up if the ESP32 does not confirm it', async () => {
  await sender.send({ tapId: 2, action: 'open', durationSec: 300 }, dispatch);
  expect(openTap).toHaveBeenCalledExactlyOnceWith(2, 300);
  const sent = [
    { type: 'command-sent', tapId: 2, action: 'open', attempt: 1 },
    { type: 'command-accepted', tapId: 2, attempt: 1, commandId },
  ];
  expect(actions).toEqual(sent);
  vi.advanceTimersByTime(CONFIRM_TIMEOUT_MS - 1);
  expect(actions).toEqual(sent);
  vi.advanceTimersByTime(1);
  const failure = { kind: 'not-confirmed' };
  expect(actions.at(-1)).toEqual({ type: 'command-failed', tapId: 2, attempt: 1, failure });
  expect(openTap).toHaveBeenCalledOnce();
});

it('sends a close, and numbers every command', async () => {
  await sender.send({ tapId: 2, action: 'close' }, dispatch);
  await sender.send({ tapId: 3, action: 'close' }, dispatch);
  expect(closeTap.mock.calls).toEqual([[2], [3]]);
  expect(actions[0]).toMatchObject({ type: 'command-sent', action: 'close', attempt: 1 });
  expect(actions[2]).toMatchObject({ type: 'command-sent', action: 'close', attempt: 2 });
});

it.each([
  [new ApiError('DEVICE_OFFLINE', 'offline'), { kind: 'error', code: 'DEVICE_OFFLINE' }],
  [new TypeError('Failed to fetch'), { kind: 'no-answer' }],
])('reports the failure %s', async (error, failure) => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  closeTap.mockRejectedValue(error);
  await sender.send({ tapId: 2, action: 'close' }, dispatch);
  expect(actions.at(-1)).toEqual({ type: 'command-failed', tapId: 2, attempt: 1, failure });
  expect(vi.getTimerCount()).toBe(0);
});
