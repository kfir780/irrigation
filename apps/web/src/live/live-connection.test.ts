import { SSE_EVENTS, SSE_PING_INTERVAL_SEC, SSE_SILENCE_TIMEOUT_SEC } from '@irrigation/contract';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeLiveSources } from '../testing/fake-live-source.ts';
import { systemState } from '../testing/states.ts';
import { LiveConnection, RETRY_DELAY_MS } from './live-connection.ts';
import type { LiveAction } from './live-reducer.ts';

const SILENCE_MS = SSE_SILENCE_TIMEOUT_SEC * 1000;
const PING_MS = SSE_PING_INTERVAL_SEC * 1000;
const LOST: LiveAction = { type: 'connection-lost' };
const STATE: LiveAction = { type: 'state', state: systemState() };

let sources: FakeLiveSources;
let actions: LiveAction[];
let stop: () => void;

beforeEach(() => {
  vi.useFakeTimers();
  sources = new FakeLiveSources();
  actions = [];
  stop = new LiveConnection(sources.open).start((action) => actions.push(action));
});
afterEach(() => {
  stop();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function showPage(visibility: DocumentVisibilityState): void {
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(visibility);
  document.dispatchEvent(new Event('visibilitychange'));
}

it('passes on each state', () => {
  sources.latest.receiveState(systemState());
  expect(actions).toEqual([STATE]);
});

it('passes on each rejected command', () => {
  const rejection = {
    commandId: crypto.randomUUID(),
    tapId: 2,
    reason: 'SYSTEM_INACTIVE',
  } as const;
  sources.latest.receive(SSE_EVENTS.commandRejected, JSON.stringify(rejection));
  expect(actions).toEqual([{ type: 'command-rejected', rejection }]);
});

it('passes on that the history changed', () => {
  sources.latest.receive(SSE_EVENTS.historyChanged, '{}');
  expect(actions).toEqual([{ type: 'history-changed' }]);
});

it.each(['not JSON', '{"online":true}', 'null'])('logs and ignores the bad state %j', (data) => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  sources.latest.receive(SSE_EVENTS.state, data);
  expect(actions).toEqual([]);
  expect(log).toHaveBeenCalledOnce();
  sources.latest.receiveState(systemState());
  expect(actions).toEqual([STATE]);
});

describe('after an error', () => {
  it('opens a new stream a moment later, again and again', () => {
    for (let attempt = 1; attempt <= 3; attempt++) {
      const failed = sources.latest;
      failed.fail();
      expect(failed.closed).toBe(true);
      vi.advanceTimersByTime(RETRY_DELAY_MS - 1);
      expect(sources.all).toHaveLength(attempt);
      vi.advanceTimersByTime(1);
      expect(sources.all).toHaveLength(attempt + 1);
    }
    expect(actions).toEqual([LOST, LOST, LOST]);
  });

  it('ignores what the old stream still sends', () => {
    const old = sources.latest;
    old.fail();
    vi.advanceTimersByTime(RETRY_DELAY_MS);
    old.receiveState(systemState());
    old.fail();
    expect(actions).toEqual([LOST]);
    expect(sources.latest.closed).toBe(false);
  });
});

describe('a silent stream', () => {
  it('is replaced after the silence timeout, also if nothing ever arrived', () => {
    const silent = sources.latest;
    vi.advanceTimersByTime(SILENCE_MS - 1);
    expect(actions).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(actions).toEqual([LOST]);
    expect(silent.closed).toBe(true);
    vi.advanceTimersByTime(RETRY_DELAY_MS);
    expect(sources.all).toHaveLength(2);
  });

  it.each(Object.values(SSE_EVENTS))('is not silent if it sends a %s event', (event) => {
    // '{}' is not a valid state or rejection, so the app logs an error. It still shows that the
    // connection is alive.
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.advanceTimersByTime(SILENCE_MS - 1);
    sources.latest.receive(event, '{}');
    vi.advanceTimersByTime(SILENCE_MS - 1);
    expect(actions).not.toContainEqual(LOST);
    vi.advanceTimersByTime(1);
    expect(actions).toContainEqual(LOST);
  });
});

describe('when the page is shown again', () => {
  it('reconnects at once if a ping was missed, also if the timers were frozen', () => {
    showPage('hidden');
    vi.setSystemTime(Date.now() + PING_MS + 1); // Moves the clock, but runs no timers.
    showPage('visible');
    expect(sources.all.map(({ closed }) => closed)).toEqual([true, false]);
    expect(actions).toEqual([LOST]);
  });

  it('keeps a stream that was heard recently', () => {
    showPage('hidden');
    vi.setSystemTime(Date.now() + PING_MS);
    showPage('visible');
    expect(sources.all).toHaveLength(1);
    expect(actions).toEqual([]);
  });

  it('does not wait for the next retry', () => {
    sources.latest.fail();
    showPage('visible');
    expect(sources.all).toHaveLength(2);
    vi.advanceTimersByTime(RETRY_DELAY_MS);
    expect(sources.all).toHaveLength(2);
  });
});

it('reconnects at once when the network is back', () => {
  window.dispatchEvent(new Event('online'));
  expect(sources.all.map(({ closed }) => closed)).toEqual([true, false]);
});

it('does nothing more once stopped', () => {
  stop();
  expect(sources.latest.closed).toBe(true);
  expect(vi.getTimerCount()).toBe(0);
  window.dispatchEvent(new Event('online'));
  showPage('visible');
  expect(sources.all).toHaveLength(1);
});
