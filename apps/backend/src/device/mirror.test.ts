import { beforeEach, describe, expect, it } from 'vitest';
import { BOOT } from '../testing/fake-transport.js';
import { DeviceMirror } from './mirror.js';

const NOW = new Date('2026-12-10T04:00:00.000Z');
const BOOTED_AT = new Date('2026-12-10T03:00:00.000Z');
const state = {
  ...BOOT,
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
  mirror.updateStatus({ online: true });
  expect(mirror.snapshot().online).toBe(true);
  mirror.updateStatus({ online: false });
  expect(mirror.snapshot().online).toBe(false);
});

describe('silent', () => {
  it('is offline while silent, whatever the status says, until a fresh state arrives', () => {
    mirror.updateStatus({ online: true });
    mirror.updateState(state, false);
    mirror.markSilent();
    expect(mirror.snapshot().online).toBe(false);
    expect(mirror.snapshot().taps[0]?.endsAt).toBeUndefined();
    mirror.updateStatus({ online: true });
    mirror.updateState(state, true);
    expect(mirror.isSilent()).toBe(true);
    mirror.updateState(state, false);
    expect(mirror.snapshot().online).toBe(true);
    expect(mirror.isSilent()).toBe(false);
  });

  it('is still offline after a fresh state if the status says so', () => {
    mirror.markSilent();
    mirror.updateState(state, false);
    expect(mirror.snapshot().online).toBe(false);
  });
});

describe('boot', () => {
  it('is known from a fresh state only', () => {
    mirror.updateState(state, true);
    expect(mirror.snapshot().boot).toBeUndefined();
    mirror.updateState(state, false);
    expect(mirror.snapshot().boot?.at).toEqual(BOOTED_AT);
    mirror.brokerLost();
    expect(mirror.snapshot().boot).toBeUndefined();
  });

  it('does not depend on the status', () => {
    mirror.updateState(state, false);
    mirror.updateStatus({ online: false });
    mirror.updateStatus({ online: true });
    expect(mirror.snapshot().boot?.at).toEqual(BOOTED_AT);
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
      boot: { bootId: BOOT.bootId, at: BOOTED_AT, resetReason: 'POWER_ON' },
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
    mirror.updateState({ ...BOOT, active: false, taps: [{ tapId: 1, open: false }] }, false);
    expect(mirror.snapshot()).toMatchObject({ active: false, taps: [{ tapId: 1, open: false }] });
    expect(mirror.snapshot().taps).toHaveLength(1);
  });
});

it('is offline without the broker, and knows no end time until a fresh state arrives', () => {
  const tap = { tapId: 1, open: true, endsAt: undefined };
  mirror.updateStatus({ online: true });
  mirror.updateState(state, false);

  mirror.brokerLost();
  expect(mirror.snapshot()).toMatchObject({ online: false, active: true });
  expect(mirror.snapshot().taps[0]).toEqual(tap);

  mirror.updateStatus({ online: true });
  mirror.updateState(state, true);
  expect(mirror.snapshot().taps[0]).toEqual(tap);

  mirror.updateState(state, false);
  expect(mirror.snapshot().taps[0]?.endsAt).toEqual(new Date('2026-12-10T04:01:30.000Z'));
});
