import {
  commandRejectionSchema,
  COMMAND_MAX_DURATION_SEC,
  deviceStateSchema,
  deviceStatusSchema,
  TOPICS,
  type TopicSpec,
} from '@irrigation/contract';
import { beforeEach, describe, expect, it } from 'vitest';
import { SimulatedDevice } from './device.js';
import { COMMAND_TOPICS, DeviceMessages } from './messages.js';

const commandId = '3f2b8a52-6c1d-4e0f-9a7b-5d4c3b2a1f00';
const bootId = '0a1b2c3d';

let now: number;
let published: { spec: TopicSpec; payload: object }[];
let logged: string[];
let messages: DeviceMessages;
beforeEach(() => {
  now = 0;
  published = [];
  logged = [];
  const device = new SimulatedDevice(
    [1, 2],
    () => now,
    () => bootId,
    true,
  );
  messages = new DeviceMessages(
    device,
    () => now,
    (spec, payload) => published.push({ spec, payload }),
    (message) => logged.push(message),
  );
});

const send = (spec: TopicSpec, payload: object) => {
  messages.receive(spec.topic, JSON.stringify(payload));
};
const online = { spec: TOPICS.status, payload: { online: true } };
const state = (active: boolean, ...taps: object[]) => ({
  spec: TOPICS.state,
  payload: {
    bootId,
    uptimeSec: expect.any(Number) as unknown, // Checked in device.test.ts.
    resetReason: 'POWER_ON',
    active,
    taps,
  },
});

it('subscribes to the command topics', () => {
  expect(COMMAND_TOPICS.map(({ topic }) => topic)).toEqual([
    'irrigation/cmd/tap',
    'irrigation/cmd/active',
    'irrigation/cmd/report',
  ]);
});

it('announces its state and that it is online', () => {
  messages.announce();
  expect(published).toEqual([
    state(true, { tapId: 1, open: false }, { tapId: 2, open: false }),
    online,
  ]);
  expect(deviceStateSchema.safeParse(published[0]?.payload).success).toBe(true);
  expect(deviceStatusSchema.safeParse(published[1]?.payload).success).toBe(true);
});

describe('commands', () => {
  it('publishes the full state after open and close', () => {
    send(TOPICS.cmdTap, { commandId, action: 'open', tapId: 2, durationSec: 60 });
    send(TOPICS.cmdTap, { commandId, action: 'close', tapId: 2 });
    expect(published).toEqual([
      state(true, { tapId: 1, open: false }, { tapId: 2, open: true, remainingSec: 60 }),
      state(true, { tapId: 1, open: false }, { tapId: 2, open: false }),
    ]);
  });

  it('publishes the state when the mode changes', () => {
    send(TOPICS.cmdActive, { commandId, active: false });
    expect(published).toEqual([state(false, { tapId: 1, open: false }, { tapId: 2, open: false })]);
  });

  it('publishes nothing when nothing changed', () => {
    send(TOPICS.cmdTap, { commandId, action: 'close', tapId: 1 });
    send(TOPICS.cmdActive, { commandId, active: true });
    expect(published).toEqual([]);
  });

  it.each([
    ['UNKNOWN_TAP', { tapId: 7, durationSec: 60 }],
    ['DURATION_TOO_LONG', { tapId: 1, durationSec: COMMAND_MAX_DURATION_SEC + 1 }],
  ])('publishes only the rejection for %s', (reason, command) => {
    send(TOPICS.cmdTap, { commandId, action: 'open', ...command });
    expect(published).toEqual([{ spec: TOPICS.eventRejected, payload: { commandId, reason } }]);
    expect(commandRejectionSchema.safeParse(published[0]?.payload).success).toBe(true);
  });

  it.each([
    ['text that is not JSON', TOPICS.cmdTap.topic, 'open!'],
    ['an empty message', TOPICS.cmdActive.topic, ''],
    [
      'an open without a duration',
      TOPICS.cmdTap.topic,
      JSON.stringify({ commandId, action: 'open', tapId: 1 }),
    ],
    [
      'an open for 0 seconds',
      TOPICS.cmdTap.topic,
      JSON.stringify({ commandId, action: 'open', tapId: 1, durationSec: 0 }),
    ],
    [
      'a tap command without an action',
      TOPICS.cmdTap.topic,
      JSON.stringify({ commandId, tapId: 1, durationSec: 60 }),
    ],
    ['a report without a commandId', TOPICS.cmdReport.topic, '{}'],
    ['another topic', 'irrigation/other', JSON.stringify({ commandId, tapId: 1 })],
  ])('logs and ignores %s', (_name, topic, text) => {
    messages.receive(topic, text);
    expect(published).toEqual([]);
    expect(logged).toEqual(['ignored invalid message']);
  });
});

describe('reports', () => {
  it('answers a report command at once with the current time left', () => {
    send(TOPICS.cmdTap, { commandId, action: 'open', tapId: 1, durationSec: 600 });
    published = [];
    now = 10_000;
    send(TOPICS.cmdReport, { commandId });
    expect(published).toEqual([
      state(true, { tapId: 1, open: true, remainingSec: 590 }, { tapId: 2, open: false }),
      online,
    ]);
  });

  it('answers a report command also when every tap is closed', () => {
    send(TOPICS.cmdReport, { commandId });
    expect(published).toEqual([
      state(true, { tapId: 1, open: false }, { tapId: 2, open: false }),
      online,
    ]);
  });

  it('publishes the state every 30 seconds while a tap is open', () => {
    send(TOPICS.cmdTap, { commandId, action: 'open', tapId: 1, durationSec: 600 });
    published = [];
    for (now = 0; now <= 60_000; now += 200) messages.tick();
    expect(published).toEqual([
      state(true, { tapId: 1, open: true, remainingSec: 570 }, { tapId: 2, open: false }),
      state(true, { tapId: 1, open: true, remainingSec: 540 }, { tapId: 2, open: false }),
    ]);
  });

  it('counts the 30 seconds from the last state it published', () => {
    send(TOPICS.cmdTap, { commandId, action: 'open', tapId: 1, durationSec: 600 });
    now = 20_000;
    send(TOPICS.cmdReport, { commandId });
    published = [];
    now = 49_999;
    messages.tick();
    expect(published).toEqual([]);
    now = 50_000;
    messages.tick();
    expect(published).toHaveLength(1);
  });

  it('publishes the state every 60 seconds while every tap is closed, as a heartbeat', () => {
    messages.announce();
    published = [];
    for (now = 0; now <= 130_000; now += 200) messages.tick();
    const closed = state(true, { tapId: 1, open: false }, { tapId: 2, open: false });
    expect(published).toEqual([closed, closed]); // At 60 and 120 seconds.
  });

  it('counts the 60 seconds from the last state it published', () => {
    now = 40_000;
    send(TOPICS.cmdReport, { commandId });
    published = [];
    now = 99_999;
    messages.tick();
    expect(published).toEqual([]);
    now = 100_000;
    messages.tick();
    expect(published).toHaveLength(1);
  });

  it('goes from 60 to 30 seconds when a tap opens', () => {
    messages.announce();
    now = 50_000;
    send(TOPICS.cmdTap, { commandId, action: 'open', tapId: 1, durationSec: 600 });
    published = [];
    now = 79_999;
    messages.tick();
    expect(published).toEqual([]);
    now = 80_000;
    messages.tick();
    expect(published).toHaveLength(1);
  });

  it('goes back to 60 seconds once every tap is closed', () => {
    send(TOPICS.cmdTap, { commandId, action: 'open', tapId: 1, durationSec: 600 });
    now = 10_000;
    send(TOPICS.cmdTap, { commandId, action: 'close', tapId: 1 });
    published = [];
    now = 69_999;
    messages.tick();
    expect(published).toEqual([]);
    now = 70_000;
    messages.tick();
    expect(published).toHaveLength(1);
  });
});

it('publishes the state when a tap closes by itself, and only then', () => {
  send(TOPICS.cmdTap, { commandId, action: 'open', tapId: 1, durationSec: 60 });
  now = 59_000;
  messages.tick(); // The regular report: still open.
  published = [];
  now = 59_999;
  messages.tick();
  expect(published).toEqual([]);
  now = 60_000;
  messages.tick();
  messages.tick();
  expect(published).toEqual([state(true, { tapId: 1, open: false }, { tapId: 2, open: false })]);
});
