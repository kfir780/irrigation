import { COMMAND_MAX_DURATION_SEC, deviceStateSchema } from '@irrigation/contract';
import { beforeEach, describe, expect, it } from 'vitest';
import { SimulatedDevice } from './device.js';

const TAP_IDS = [1, 2, 3, 4, 5, 6];
const commandId = '3f2b8a52-6c1d-4e0f-9a7b-5d4c3b2a1f00';

let now: number;
let boots: number;
const newBootId = () => `0000000${String(++boots)}`;
let device: SimulatedDevice;
beforeEach(() => {
  now = 5_000;
  boots = 0;
  device = new SimulatedDevice(TAP_IDS, () => now, newBootId, true);
});

const advance = (sec: number) => {
  now += sec * 1000;
};
const open = (tapId: number, durationSec = 60) => device.open({ commandId, tapId, durationSec });
const close = (tapId: number) => device.close({ commandId, tapId });
const setActive = (active: boolean) => device.setActive({ commandId, active });
const tapState = (tapId: number) => device.state().taps.find((tap) => tap.tapId === tapId);
const openTaps = () =>
  device
    .state()
    .taps.filter((tap) => tap.open)
    .map((tap) => tap.tapId);
const rejection = (reason: string) => ({ outcome: 'rejected', rejection: { commandId, reason } });

describe('boot', () => {
  it('starts with every tap closed', () => {
    expect(device.state()).toEqual({
      bootId: '00000001',
      uptimeSec: 0,
      resetReason: 'POWER_ON',
      active: true,
      taps: TAP_IDS.map((tapId) => ({ tapId, open: false })),
    });
    expect(device.mainOpen).toBe(false);
  });

  it('is inactive if it never received the active flag', () => {
    expect(new SimulatedDevice(TAP_IDS, () => now, newBootId).state().active).toBe(false);
  });

  it('closes every tap on reboot and forgets the timers', () => {
    open(1);
    open(2);
    device.reboot('WATCHDOG');
    expect(openTaps()).toEqual([]);
    expect(device.mainOpen).toBe(false);
    advance(60);
    expect(device.tick()).toBe(false);
  });

  it.each([true, false])('keeps the active flag (%s) on reboot', (active) => {
    setActive(active);
    device.reboot('WATCHDOG');
    expect(device.state().active).toBe(active);
  });
});

describe('the boot in the state', () => {
  it('keeps its id and reason, and counts the whole seconds', () => {
    advance(61.9);
    open(1);
    expect(device.state()).toMatchObject({
      bootId: '00000001',
      uptimeSec: 61,
      resetReason: 'POWER_ON',
    });
  });

  it('is a new one after a reboot', () => {
    advance(60);
    device.reboot('BROWNOUT');
    advance(2);
    expect(device.state()).toMatchObject({
      bootId: '00000002',
      uptimeSec: 2,
      resetReason: 'BROWNOUT',
    });
  });
});

describe('open', () => {
  it('opens only the given tap, with its remaining time', () => {
    expect(open(3, 90)).toEqual({ outcome: 'changed' });
    expect(openTaps()).toEqual([3]);
    expect(tapState(3)).toEqual({ tapId: 3, open: true, remainingSec: 90 });
  });

  it('reports state that matches the contract', () => {
    open(3);
    expect(deviceStateSchema.parse(device.state())).toEqual(device.state());
  });

  it.each([
    ['longer', 100],
    ['shorter', 20],
  ])('replaces the remaining time of an open tap with a %s one', (_name, durationSec) => {
    open(1, 60);
    advance(10);
    expect(open(1, durationSec)).toEqual({ outcome: 'changed' });
    expect(tapState(1)?.remainingSec).toBe(durationSec);
  });

  it('rejects an unknown tap', () => {
    expect(open(7)).toEqual(rejection('UNKNOWN_TAP'));
  });

  it('accepts the max duration and rejects one second more', () => {
    expect(open(1, COMMAND_MAX_DURATION_SEC + 1)).toEqual(rejection('DURATION_TOO_LONG'));
    expect(openTaps()).toEqual([]);
    expect(open(1, COMMAND_MAX_DURATION_SEC)).toEqual({ outcome: 'changed' });
  });

  it('can have a lower max than the contract, like firmware with a different limit', () => {
    device = new SimulatedDevice(TAP_IDS, () => now, newBootId, true, 'POWER_ON', 60);
    expect(open(1, 61)).toEqual(rejection('DURATION_TOO_LONG'));
    expect(openTaps()).toEqual([]);
    expect(open(1, 60)).toEqual({ outcome: 'changed' });
  });

  it('keeps the running timer when a new open is rejected', () => {
    open(1, 60);
    open(1, COMMAND_MAX_DURATION_SEC + 1);
    expect(tapState(1)?.remainingSec).toBe(60);
  });

  it('rejects while inactive', () => {
    setActive(false);
    expect(open(1)).toEqual(rejection('SYSTEM_INACTIVE'));
    expect(openTaps()).toEqual([]);
  });
});

describe('timers', () => {
  it('closes a tap when its time is up, not before', () => {
    open(1, 60);
    now += 59_999;
    expect(device.tick()).toBe(false);
    expect(tapState(1)).toEqual({ tapId: 1, open: true, remainingSec: 1 });
    now += 1;
    expect(device.tick()).toBe(true);
    expect(tapState(1)).toEqual({ tapId: 1, open: false });
    expect(device.tick()).toBe(false);
  });

  it('times each tap on its own', () => {
    open(1, 30);
    open(2, 60);
    advance(30);
    expect(device.tick()).toBe(true);
    expect(openTaps()).toEqual([2]);
    expect(tapState(2)?.remainingSec).toBe(30);
  });

  it('closes several taps in one late tick', () => {
    open(1, 30);
    open(2, 60);
    open(3, 600);
    advance(90);
    expect(tapState(1)).toEqual({ tapId: 1, open: true, remainingSec: 0 });
    expect(device.tick()).toBe(true);
    expect(openTaps()).toEqual([3]);
  });
});

describe('close', () => {
  it('closes only the given tap', () => {
    open(1);
    open(2);
    expect(close(1)).toEqual({ outcome: 'changed' });
    expect(openTaps()).toEqual([2]);
  });

  it('does nothing when the tap is already closed', () => {
    expect(close(1)).toEqual({ outcome: 'unchanged' });
  });

  it('rejects an unknown tap', () => {
    expect(close(7)).toEqual(rejection('UNKNOWN_TAP'));
  });
});

describe('active', () => {
  it('closes every tap when it goes inactive, and does not reopen them', () => {
    open(1);
    open(2);
    expect(setActive(false)).toEqual({ outcome: 'changed' });
    expect(device.state().active).toBe(false);
    expect(openTaps()).toEqual([]);
    expect(setActive(true)).toEqual({ outcome: 'changed' });
    expect(openTaps()).toEqual([]);
  });

  it('keeps taps open when the same mode arrives again (retained message)', () => {
    open(1);
    expect(setActive(true)).toEqual({ outcome: 'unchanged' });
    expect(openTaps()).toEqual([1]);
  });
});

describe('main tap', () => {
  it('is open while at least one zone tap is open', () => {
    open(1, 30);
    open(2, 60);
    expect(device.mainOpen).toBe(true);
    close(2);
    expect(device.mainOpen).toBe(true);
    advance(30);
    device.tick();
    expect(device.mainOpen).toBe(false);
  });

  it('closes when the system goes inactive', () => {
    open(1);
    setActive(false);
    expect(device.mainOpen).toBe(false);
  });
});
