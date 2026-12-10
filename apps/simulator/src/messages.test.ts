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

let now: number;
let published: { spec: TopicSpec; payload: object }[];
let logged: string[];
let messages: DeviceMessages;
beforeEach(() => {
  now = 0;
  published = [];
  logged = [];
  const device = new SimulatedDevice([1, 2], () => now, true);
  messages = new DeviceMessages(
    device,
    (spec, payload) => published.push({ spec, payload }),
    (message) => logged.push(message),
  );
});

const send = (spec: TopicSpec, payload: object) => {
  messages.receive(spec.topic, JSON.stringify(payload));
};
const state = (active: boolean, ...taps: object[]) => ({
  spec: TOPICS.state,
  payload: { active, taps },
});

it('subscribes to the three command topics', () => {
  expect(COMMAND_TOPICS.map(({ topic }) => topic)).toEqual([
    'irrigation/cmd/open',
    'irrigation/cmd/close',
    'irrigation/cmd/active',
  ]);
});

it('announces its state first, then that it is online', () => {
  messages.announce();
  expect(published).toEqual([
    state(true, { tapId: 1, open: false }, { tapId: 2, open: false }),
    { spec: TOPICS.status, payload: { online: true } },
  ]);
  expect(deviceStateSchema.safeParse(published[0]?.payload).success).toBe(true);
  expect(deviceStatusSchema.safeParse(published[1]?.payload).success).toBe(true);
});

describe('commands', () => {
  it('publishes the full state after open and close', () => {
    send(TOPICS.cmdOpen, { commandId, tapId: 2, durationSec: 60 });
    send(TOPICS.cmdClose, { commandId, tapId: 2 });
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
    send(TOPICS.cmdClose, { commandId, tapId: 1 });
    send(TOPICS.cmdActive, { commandId, active: true });
    expect(published).toEqual([]);
  });

  it.each([
    ['UNKNOWN_TAP', { tapId: 7, durationSec: 60 }],
    ['DURATION_TOO_LONG', { tapId: 1, durationSec: COMMAND_MAX_DURATION_SEC + 1 }],
  ])('publishes only the rejection for %s', (reason, command) => {
    send(TOPICS.cmdOpen, { commandId, ...command });
    expect(published).toEqual([{ spec: TOPICS.eventRejected, payload: { commandId, reason } }]);
    expect(commandRejectionSchema.safeParse(published[0]?.payload).success).toBe(true);
  });

  it.each([
    ['text that is not JSON', TOPICS.cmdOpen.topic, 'open!'],
    ['an empty message', TOPICS.cmdActive.topic, ''],
    ['an open without a duration', TOPICS.cmdOpen.topic, JSON.stringify({ commandId, tapId: 1 })],
    [
      'an open for 0 seconds',
      TOPICS.cmdOpen.topic,
      JSON.stringify({ commandId, tapId: 1, durationSec: 0 }),
    ],
    ['another topic', 'irrigation/other', JSON.stringify({ commandId, tapId: 1 })],
  ])('logs and ignores %s', (_name, topic, text) => {
    messages.receive(topic, text);
    expect(published).toEqual([]);
    expect(logged).toEqual(['ignored invalid message']);
  });
});

it('publishes the state when a tap closes by itself, and only then', () => {
  send(TOPICS.cmdOpen, { commandId, tapId: 1, durationSec: 60 });
  published = [];
  now = 59_000;
  messages.tick();
  expect(published).toEqual([]);
  now = 60_000;
  messages.tick();
  messages.tick();
  expect(published).toEqual([state(true, { tapId: 1, open: false }, { tapId: 2, open: false })]);
});
