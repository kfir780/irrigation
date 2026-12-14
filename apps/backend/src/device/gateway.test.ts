import {
  activeCommandSchema,
  DEVICE_SILENCE_TIMEOUT_SEC,
  REPORT_TIMEOUT_SEC,
  TOPICS,
} from '@irrigation/contract';
import Fastify from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ClockJumps } from '../clock-jumps.js';
import { type Database, IN_MEMORY, openDatabase } from '../db/database.js';
import { SystemRepository } from '../repositories/system.js';
import { BOOT, FakeTransport } from '../testing/fake-transport.js';
import { DeviceGateway } from './gateway.js';
import { DeviceLiveness } from './liveness.js';
import { DeviceMirror } from './mirror.js';
import { SentCommands } from './sent-commands.js';

const commandId = '3f2b8a52-6c1d-4e0f-9a7b-5d4c3b2a1f00';

let db: Database;
let system: SystemRepository;
let transport: FakeTransport;
let mirror: DeviceMirror;
let gateway: DeviceGateway;
let logs: Record<string, unknown>[];
beforeEach(() => {
  logs = [];
  const stream = {
    write: (line: string) => {
      logs.push(JSON.parse(line) as Record<string, unknown>);
    },
  };
  const { log } = Fastify({ logger: { level: 'info', stream } });
  db = openDatabase(IN_MEMORY);
  system = new SystemRepository(db);
  transport = new FakeTransport();
  const clock = { now: () => new Date('2026-12-10T04:00:00.000Z') };
  mirror = new DeviceMirror(clock);
  const sent = new SentCommands(clock);
  const jumps = new ClockJumps(clock, () => 0, log);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  gateway = new DeviceGateway(
    transport,
    mirror,
    system,
    sent,
    jumps,
    new DeviceLiveness(),
    () => commandId,
    log,
  );
  gateway.start();
});
afterEach(() => {
  gateway.stop();
  vi.useRealTimers();
  db.$client.close();
});

const receive: FakeTransport['receive'] = (spec, payload, retained) => {
  transport.receive(spec, payload, retained);
};

it('listens to state, status and rejections', () => {
  expect(transport.topics).toEqual([TOPICS.state, TOPICS.status, TOPICS.eventRejected]);
});

describe('on every broker connect', () => {
  it('publishes the saved mode, retained, then asks for a fresh state', () => {
    transport.handlers?.connected();
    system.setActive(true);
    transport.handlers?.connected();
    expect(transport.published).toEqual([
      { spec: TOPICS.cmdActive, payload: { commandId, active: false } },
      { spec: TOPICS.cmdReport, payload: { commandId } },
      { spec: TOPICS.cmdActive, payload: { commandId, active: true } },
      { spec: TOPICS.cmdReport, payload: { commandId } },
    ]);
    expect(TOPICS.cmdActive.retain).toBe(true);
    expect(activeCommandSchema.safeParse(transport.published[0]?.payload).success).toBe(true);
    expect(logs).toContainEqual(expect.objectContaining({ msg: 'command published', commandId }));
  });

  it('does not log a command as published when it was not', () => {
    transport.online = false;
    transport.handlers?.connected();
    expect(logs.map((line) => line.msg)).toEqual([
      'command not published: no broker',
      'command not published: no broker',
    ]);
  });
});

describe('device messages', () => {
  it('updates the mirror from status and state', () => {
    receive(TOPICS.state, {
      ...BOOT,
      active: true,
      taps: [{ tapId: 1, open: true, remainingSec: 60 }],
    });
    receive(TOPICS.status, { online: true, firmwareVersion: '1.0' });
    expect(mirror.snapshot()).toEqual({
      online: true,
      active: true,
      taps: [{ tapId: 1, open: true, endsAt: new Date('2026-12-10T04:01:00.000Z') }],
      boot: {
        bootId: BOOT.bootId,
        at: new Date('2026-12-10T03:00:00.000Z'),
        resetReason: 'POWER_ON',
      },
    });
  });

  it('passes on that a state was retained', () => {
    receive(
      TOPICS.state,
      { ...BOOT, active: true, taps: [{ tapId: 1, open: true, remainingSec: 60 }] },
      true,
    );
    expect(mirror.snapshot().taps).toEqual([{ tapId: 1, open: true, endsAt: undefined }]);
  });

  it('marks the device offline when the broker is lost', () => {
    receive(TOPICS.status, { online: true });
    transport.handlers?.disconnected();
    expect(mirror.snapshot().online).toBe(false);
  });

  it('logs a rejection with its commandId', () => {
    receive(TOPICS.eventRejected, { commandId, reason: 'SYSTEM_INACTIVE' });
    expect(logs).toContainEqual(
      expect.objectContaining({
        msg: 'command rejected by the device',
        commandId,
        reason: 'SYSTEM_INACTIVE',
      }),
    );
  });

  it('tells the listeners about a fresh state before the change, and not about a retained one', () => {
    const calls: string[] = [];
    for (const name of ['a', 'b']) {
      gateway.addListener({
        stateReported: () => calls.push(`${name} reported`),
        stateChanged: () => calls.push(`${name} changed`),
      });
    }
    receive(TOPICS.state, { ...BOOT, active: true, taps: [] });
    expect(calls).toEqual(['a reported', 'b reported', 'a changed', 'b changed']);
    calls.length = 0;
    receive(TOPICS.state, { ...BOOT, active: true, taps: [] }, true);
    expect(calls).toEqual(['a changed', 'b changed']);
  });

  it('logs a failing listener and still tells the next one', () => {
    let told = false;
    gateway.addListener({
      stateChanged: () => {
        throw new Error('disk full');
      },
    });
    gateway.addListener({ stateChanged: () => (told = true) });
    receive(TOPICS.status, { online: true });
    expect(told).toBe(true);
    expect(logs).toContainEqual(
      expect.objectContaining({ level: 50, msg: 'handling a device message failed' }),
    );
  });

  it.each([
    ['text that is not JSON', TOPICS.status.topic, 'online'],
    ['a status without online', TOPICS.status.topic, '{}'],
    ['a state without taps', TOPICS.state.topic, '{"active":true}'],
    [
      'an unknown rejection reason',
      TOPICS.eventRejected.topic,
      `{"commandId":"${commandId}","reason":"X"}`,
    ],
    ['another topic', 'irrigation/other', '{"online":true}'],
  ])('logs and ignores %s', (_name, topic, text) => {
    const before = mirror.snapshot();
    transport.handlers?.message(topic, text, false);
    expect(mirror.snapshot()).toEqual(before);
    expect(logs.map((line) => line.msg)).toEqual(['ignored invalid device message']);
  });
});

describe('liveness', () => {
  const REPORT_MS = REPORT_TIMEOUT_SEC * 1000;
  const SILENCE_MS = DEVICE_SILENCE_TIMEOUT_SEC * 1000;
  const freshState = () => {
    receive(TOPICS.state, { ...BOOT, active: true, taps: [] });
  };
  /** As after a backend restart: the broker sends what it stored, then we ask for a report. */
  const connectWithRetained = () => {
    receive(TOPICS.status, { online: true }, true);
    receive(TOPICS.state, { ...BOOT, active: true, taps: [] }, true);
    transport.handlers?.connected();
  };
  const isOnline = () => mirror.snapshot().online;

  it('counts the retained status until the report times out, then is offline', () => {
    connectWithRetained();
    vi.advanceTimersByTime(REPORT_MS - 1);
    expect(isOnline()).toBe(true);
    vi.advanceTimersByTime(1);
    expect(isOnline()).toBe(false);
    expect(logs).toContainEqual(
      expect.objectContaining({
        level: 40,
        reason: 'REPORT_TIMEOUT',
        msg: expect.stringMatching(/^device silent/) as unknown,
      }),
    );
  });

  it('stays online when a fresh state answers the report in time', () => {
    connectWithRetained();
    vi.advanceTimersByTime(REPORT_MS - 1);
    freshState();
    vi.advanceTimersByTime(REPORT_MS);
    expect(isOnline()).toBe(true);
  });

  it('does not take a retained state as the answer', () => {
    connectWithRetained();
    receive(TOPICS.state, { ...BOOT, active: true, taps: [] }, true);
    vi.advanceTimersByTime(REPORT_MS);
    expect(isOnline()).toBe(false);
  });

  it('is offline after 3 missed heartbeats, and each fresh state starts the wait again', () => {
    receive(TOPICS.status, { online: true });
    freshState();
    vi.advanceTimersByTime(SILENCE_MS - 1);
    freshState();
    vi.advanceTimersByTime(SILENCE_MS - 1);
    expect(isOnline()).toBe(true);
    vi.advanceTimersByTime(1);
    expect(isOnline()).toBe(false);
    expect(logs).toContainEqual(expect.objectContaining({ reason: 'HEARTBEAT_TIMEOUT' }));
  });

  it('does not let a later report push back an earlier one that is still waiting', () => {
    connectWithRetained();
    vi.advanceTimersByTime(REPORT_MS - 1);
    transport.handlers?.connected();
    vi.advanceTimersByTime(1);
    expect(isOnline()).toBe(false);
  });

  it('is online again after a fresh state, and forgets the end times while silent', () => {
    receive(TOPICS.status, { online: true });
    receive(TOPICS.state, {
      ...BOOT,
      active: true,
      taps: [{ tapId: 1, open: true, remainingSec: 600 }],
    });
    vi.advanceTimersByTime(SILENCE_MS);
    expect(mirror.snapshot().taps).toEqual([{ tapId: 1, open: true, endsAt: undefined }]);
    freshState();
    expect(isOnline()).toBe(true);
    expect(logs).toContainEqual(
      expect.objectContaining({ msg: 'device reporting again after being silent' }),
    );
  });

  it('needs a fresh state, not just a status, to be online again', () => {
    connectWithRetained();
    vi.advanceTimersByTime(REPORT_MS);
    receive(TOPICS.status, { online: true });
    expect(isOnline()).toBe(false);
  });

  it('tells the listeners when the device goes silent', () => {
    let changed = 0;
    gateway.addListener({ stateChanged: () => changed++ });
    connectWithRetained();
    changed = 0;
    vi.advanceTimersByTime(REPORT_MS);
    expect(changed).toBe(1);
  });

  it('stops waiting when the broker is lost', () => {
    connectWithRetained();
    transport.handlers?.disconnected();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('does not wait for a report that was not sent', () => {
    transport.online = false;
    transport.handlers?.connected();
    expect(vi.getTimerCount()).toBe(0);
  });
});
