import type { SseCommandRejected } from '@irrigation/contract';
import { describe, expect, it } from 'vitest';
import { SYSTEM } from '../commands/command.ts';
import { systemState } from '../testing/states.ts';
import {
  INITIAL_LIVE_STATE,
  liveReducer,
  type LiveAction,
  type LiveState,
} from './live-reducer.ts';

const OURS = '0b6f9d2e-3c1a-4f5b-9e8d-7a6b5c4d3e2f';
const OTHER = '3f2b8a52-6c1d-4e0f-9a7b-5d4c3b2a1f00';

function run(...actions: LiveAction[]): LiveState {
  return actions.reduce(liveReducer, INITIAL_LIVE_STATE);
}

const closed: LiveAction = { type: 'state', state: systemState() };
const tap1Open: LiveAction = {
  type: 'state',
  state: systemState({ taps: [{ tapId: 1, name: 'דשא', open: true }] }),
};
const sent = (attempt = 1, action: 'open' | 'close' = 'open'): LiveAction => ({
  type: 'command-sent',
  target: 1,
  action,
  attempt,
});
const accepted: LiveAction = { type: 'command-accepted', target: 1, attempt: 1, commandId: OURS };
const notConfirmed = (attempt = 1): LiveAction => ({
  type: 'command-failed',
  target: 1,
  attempt,
  failure: { kind: 'not-confirmed' },
});
const rejected = (commandId: string): LiveAction => {
  const rejection: SseCommandRejected = { commandId, tapId: 1, reason: 'SYSTEM_INACTIVE' };
  return { type: 'command-rejected', rejection };
};
const REJECTED = { kind: 'rejected', reason: 'SYSTEM_INACTIVE' };

describe('the state', () => {
  it('is live once a state arrives, and shows the newest one', () => {
    expect(run(closed)).toMatchObject({ connection: 'live', system: systemState() });
    const offline = systemState({ online: false });
    expect(run(closed, { type: 'state', state: offline }).system).toEqual(offline);
  });

  it('stays the last one when the connection is lost, until a new one arrives', () => {
    const lost = run(closed, { type: 'connection-lost' });
    expect(lost).toMatchObject({ connection: 'reconnecting', system: systemState() });
    expect(liveReducer(lost, closed).connection).toBe('live');
  });

  it('does not call a command failed while the connection is lost, until a state decides', () => {
    const lost: LiveAction = { type: 'connection-lost' };
    const noAnswer = { kind: 'no-answer' } as const;
    const failed: LiveAction = { type: 'command-failed', target: 1, attempt: 1, failure: noAnswer };
    // Just before the connection was lost, or meanwhile: a phone runs its frozen timers in any order.
    for (const actions of [
      [accepted, notConfirmed(), lost],
      [accepted, lost, notConfirmed()],
      [failed, lost],
      [lost, failed],
      [lost, failed, lost],
    ]) {
      const waiting = run(closed, sent(), ...actions);
      expect(waiting.commands.get(1)).toMatchObject({ action: 'open', attempt: 1 });
      expect(waiting.commands.get(1)?.failure).toBeUndefined();
      expect(liveReducer(waiting, tap1Open).commands.size).toBe(0);
      const kind = actions.includes(failed) ? 'no-answer' : 'not-confirmed';
      expect(liveReducer(waiting, closed).commands.get(1)?.failure).toEqual({ kind });
    }
  });

  it('keeps a certain failure when the connection is lost', () => {
    const lost = run(closed, sent(), accepted, rejected(OURS), { type: 'connection-lost' });
    expect(lost.commands.get(1)?.failure).toEqual(REJECTED);
  });

  it('is never changed by a command', () => {
    const before = run(closed);
    const after = [sent(), accepted, notConfirmed()].reduce(liveReducer, before);
    expect(after.system).toBe(before.system);
  });
});

describe('a command for the system', () => {
  const on: LiveAction = closed;
  const off: LiveAction = { type: 'state', state: systemState({ active: false }) };
  const forSystem = (action: 'activate' | 'deactivate'): LiveAction => ({
    type: 'command-sent',
    target: SYSTEM,
    action,
    attempt: 1,
  });

  it('waits until the ESP32 reports the mode', () => {
    expect(run(on, forSystem('deactivate'), on).commands.size).toBe(1);
    expect(run(on, forSystem('deactivate'), off).commands.size).toBe(0);
    expect(run(off, forSystem('activate'), off).commands.size).toBe(1);
    expect(run(off, forSystem('activate'), on).commands.size).toBe(0);
  });

  it('is kept apart from the commands of the taps', () => {
    const state = run(on, sent(), forSystem('deactivate'), off);
    expect([...state.commands.keys()]).toEqual([1]);
  });
});

describe('a command', () => {
  it('waits until the tap does what was asked', () => {
    const waiting = run(closed, sent(), accepted, closed);
    expect(waiting.commands.get(1)).toMatchObject({ action: 'open', commandId: OURS });
    expect(waiting.commands.get(1)?.failure).toBeUndefined();
    expect(liveReducer(waiting, tap1Open).commands.size).toBe(0);
  });

  it('is done when a close is reported, not while the tap is still open', () => {
    const waiting = run(tap1Open, sent(1, 'close'), tap1Open);
    expect(waiting.commands.size).toBe(1);
    expect(liveReducer(waiting, closed).commands.size).toBe(0);
  });

  it('is not brought back by an answer that comes after the state', () => {
    expect(run(closed, sent(), tap1Open, accepted, notConfirmed()).commands.size).toBe(0);
  });

  it('fails when the ESP32 rejects it, also if that arrives before the commandId', () => {
    expect(run(sent(), accepted, rejected(OURS)).commands.get(1)?.failure).toEqual(REJECTED);
    expect(run(sent(), rejected(OURS), accepted).commands.get(1)?.failure).toEqual(REJECTED);
  });

  it("ignores the rejection of someone else's command", () => {
    const state = run(sent(), rejected(OTHER), accepted, rejected(OTHER));
    expect(state.commands.get(1)).toMatchObject({ commandId: OURS });
    expect(state.commands.get(1)?.failure).toBeUndefined();
  });

  it('keeps its first failure', () => {
    const state = run(sent(), accepted, rejected(OURS), notConfirmed());
    expect(state.commands.get(1)?.failure).toEqual(REJECTED);
  });

  it('ignores the late failure of an older command', () => {
    expect(run(sent(1), sent(2), notConfirmed(1)).commands.get(1)?.failure).toBeUndefined();
  });

  it('leaves the screen when the user hides its failure, or when the tap obeys after all', () => {
    const failed = run(closed, sent(), notConfirmed());
    expect(failed.commands.size).toBe(1);
    expect(liveReducer(failed, { type: 'failure-hidden', target: 1 }).commands.size).toBe(0);
    expect(liveReducer(failed, tap1Open).commands.size).toBe(0);
  });
});
