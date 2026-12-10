import { beforeEach, describe, expect, it } from 'vitest';
import { ONLINE } from '../testing/fake-transport.js';
import { DeviceMirror } from './mirror.js';

const NOW = new Date('2026-12-10T04:00:00.000Z');
const state = {
  active: true,
  taps: [
    { tapId: 1, open: true, remainingSec: 90 },
    { tapId: 2, open: false },
  ],
};

let now: Date;
let mirror: DeviceMirror;
beforeEach(() => {
  now = NOW;
  mirror = new DeviceMirror({ now: () => now });
});

it('starts offline, with nothing known', () => {
  expect(mirror.snapshot()).toEqual({ online: false, active: undefined, taps: [] });
});

it('follows the status of the device', () => {
  mirror.updateStatus(ONLINE, false);
  expect(mirror.snapshot().online).toBe(true);
  mirror.updateStatus({ online: false }, false);
  expect(mirror.snapshot().online).toBe(false);
});

describe('boot', () => {
  const watchdog = { online: true, resetReason: 'WATCHDOG', uptimeSec: 5 } as const;
  const boot = { at: new Date('2026-12-10T03:59:55.000Z'), resetReason: 'WATCHDOG' };

  it('is the time of the status minus the uptime, and stays fixed', () => {
    mirror.updateStatus(watchdog, false);
    now = new Date(NOW.getTime() + 30_000);
    expect(mirror.snapshot().boot).toEqual(boot);
  });

  it('is not guessed from a retained status', () => {
    mirror.updateStatus(watchdog, true);
    expect(mirror.snapshot()).toMatchObject({ online: true, boot: undefined });
  });

  it('is unknown after the device or the broker was lost', () => {
    mirror.updateStatus(watchdog, false);
    mirror.updateStatus({ online: false }, false);
    expect(mirror.snapshot().boot).toBeUndefined();
    mirror.updateStatus(watchdog, false);
    mirror.brokerLost();
    expect(mirror.snapshot().boot).toBeUndefined();
  });
});

describe('state', () => {
  it('turns remainingSec into an end time that stays fixed', () => {
    mirror.updateState(state, false);
    now = new Date(NOW.getTime() + 30_000);
    expect(mirror.snapshot()).toEqual({
      online: false,
      active: true,
      taps: [
        { tapId: 1, open: true, endsAt: new Date('2026-12-10T04:01:30.000Z') },
        { tapId: 2, open: false, endsAt: undefined },
      ],
    });
  });

  it('does not guess an end time from a retained state', () => {
    mirror.updateState(state, true);
    expect(mirror.snapshot().taps[0]).toEqual({ tapId: 1, open: true, endsAt: undefined });
    mirror.updateState(state, false);
    expect(mirror.snapshot().taps[0]?.endsAt).toBeDefined();
  });

  it('replaces the whole state, also when the tap is still past its end time', () => {
    mirror.updateState(state, false);
    now = new Date(NOW.getTime() + 120_000);
    expect(mirror.snapshot().taps[0]?.open).toBe(true); // Only the device says it closed.
    mirror.updateState({ active: false, taps: [{ tapId: 1, open: false }] }, false);
    expect(mirror.snapshot()).toMatchObject({ active: false, taps: [{ tapId: 1, open: false }] });
    expect(mirror.snapshot().taps).toHaveLength(1);
  });
});

it('is offline without the broker, and knows no end time until a fresh state arrives', () => {
  const tap = { tapId: 1, open: true, endsAt: undefined };
  mirror.updateStatus(ONLINE, false);
  mirror.updateState(state, false);

  mirror.brokerLost();
  expect(mirror.snapshot()).toMatchObject({ online: false, active: true });
  expect(mirror.snapshot().taps[0]).toEqual(tap);

  mirror.updateStatus(ONLINE, false);
  mirror.updateState(state, true);
  expect(mirror.snapshot().taps[0]).toEqual(tap);

  mirror.updateState(state, false);
  expect(mirror.snapshot().taps[0]?.endsAt).toEqual(new Date('2026-12-10T04:01:30.000Z'));
});
