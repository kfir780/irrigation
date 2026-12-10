import type { DeviceState, TopicSpec } from '@irrigation/contract';
import type { Transport, TransportHandlers } from '../device/transport.js';

/** The boot in the state of a device that has been running for an hour. */
export const BOOT: Omit<DeviceState, 'active' | 'taps'> = {
  bootId: '0a1b2c3d',
  uptimeSec: 3600,
  resetReason: 'POWER_ON',
};

/** A broker connection for tests: records what is published, and plays the device's messages. */
export class FakeTransport implements Transport {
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

  receive(spec: TopicSpec, payload: object, retained = false): void {
    this.handlers?.message(spec.topic, JSON.stringify(payload), retained);
  }
}
