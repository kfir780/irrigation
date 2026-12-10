import { activeCommandSchema, TOPICS, type TopicSpec } from '@irrigation/contract';
import Fastify from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type Database, IN_MEMORY, openDatabase } from '../db/database.js';
import { SystemRepository } from '../repositories/system.js';
import { DeviceGateway } from './gateway.js';
import { DeviceMirror } from './mirror.js';
import type { Transport, TransportHandlers } from './transport.js';

const commandId = '3f2b8a52-6c1d-4e0f-9a7b-5d4c3b2a1f00';

class FakeTransport implements Transport {
  online = true;
  topics: readonly TopicSpec[] = [];
  handlers: TransportHandlers | undefined;
  readonly published: { spec: TopicSpec; payload: object }[] = [];

  start(topics: readonly TopicSpec[], handlers: TransportHandlers): void {
    this.topics = topics;
    this.handlers = handlers;
  }

  publish(spec: TopicSpec, payload: object): boolean {
    if (this.online) this.published.push({ spec, payload });
    return this.online;
  }
}

let db: Database;
let system: SystemRepository;
let transport: FakeTransport;
let mirror: DeviceMirror;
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
  mirror = new DeviceMirror({ now: () => new Date('2026-12-10T04:00:00.000Z') });
  new DeviceGateway(transport, mirror, system, () => commandId, log).start();
});
afterEach(() => {
  db.$client.close();
});

const receive = (spec: TopicSpec, payload: object, retained = false) =>
  transport.handlers?.message(spec.topic, JSON.stringify(payload), retained);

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
    receive(TOPICS.state, { active: true, taps: [{ tapId: 1, open: true, remainingSec: 60 }] });
    receive(TOPICS.status, { online: true, firmwareVersion: '1.0' });
    expect(mirror.snapshot()).toEqual({
      online: true,
      active: true,
      taps: [{ tapId: 1, open: true, endsAt: new Date('2026-12-10T04:01:00.000Z') }],
    });
  });

  it('passes on that a state was retained', () => {
    receive(
      TOPICS.state,
      { active: true, taps: [{ tapId: 1, open: true, remainingSec: 60 }] },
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
