import {
  activeCommandSchema,
  closeCommandSchema,
  openCommandSchema,
  TOPICS,
  type DeviceStatus,
  type TopicSpec,
} from '@irrigation/contract';
import { z } from 'zod';
import type { CommandResult, SimulatedDevice } from './device.js';

export type Publish = (spec: TopicSpec, payload: object) => void;
export type Log = (message: string, data?: object) => void;

/** The topics the device subscribes to. */
export const COMMAND_TOPICS: readonly TopicSpec[] = [
  TOPICS.cmdOpen,
  TOPICS.cmdClose,
  TOPICS.cmdActive,
];

export const ONLINE: DeviceStatus = { online: true };
/** Also the Last Will: the broker publishes it when the device disappears. */
export const OFFLINE: DeviceStatus = { online: false };

/** Without the contract's max: the device checks it itself, to answer DURATION_TOO_LONG. */
const receivedOpenSchema = openCommandSchema.extend({ durationSec: z.number().int().min(1) });

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined; // Fails every command schema, so it is logged as invalid.
  }
}

/** Turns MQTT messages into device commands, and device changes into MQTT messages (DESIGN.md §4). */
export class DeviceMessages {
  constructor(
    private readonly device: SimulatedDevice,
    private readonly publish: Publish,
    private readonly log: Log,
  ) {}

  /** Undefined if the message is not a valid command. */
  private run(topic: string, payload: unknown): CommandResult | undefined {
    switch (topic) {
      case TOPICS.cmdOpen.topic: {
        const { data } = receivedOpenSchema.safeParse(payload);
        return data && this.device.open(data);
      }
      case TOPICS.cmdClose.topic: {
        const { data } = closeCommandSchema.safeParse(payload);
        return data && this.device.close(data);
      }
      case TOPICS.cmdActive.topic: {
        const { data } = activeCommandSchema.safeParse(payload);
        return data && this.device.setActive(data);
      }
      default:
        return undefined;
    }
  }

  private publishState(): void {
    this.publish(TOPICS.state, this.device.state());
  }

  /** Call once subscribed. State goes first, so it is current when the device appears online. */
  announce(): void {
    this.publishState();
    this.publish(TOPICS.status, ONLINE);
  }

  receive(topic: string, text: string): void {
    const payload = parseJson(text);
    const result = this.run(topic, payload);
    if (!result) {
      this.log('ignored invalid message', { topic, text });
      return;
    }
    this.log('command received', { topic, payload, outcome: result.outcome });
    if (result.outcome === 'changed') this.publishState();
    if (result.outcome === 'rejected') this.publish(TOPICS.eventRejected, result.rejection);
  }

  /** Call regularly: closes the taps whose time is up. */
  tick(): void {
    if (this.device.tick()) {
      this.log('time is up, tap closed');
      this.publishState();
    }
  }
}
