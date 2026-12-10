import type { TopicSpec } from '@irrigation/contract';
import type { Transport, TransportHandlers } from '../device/transport.js';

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
