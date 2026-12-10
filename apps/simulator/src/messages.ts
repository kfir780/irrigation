import {
  activeCommandSchema,
  closeCommandSchema,
  openCommandSchema,
  reportCommandSchema,
  STATE_REPORT_INTERVAL_SEC,
  TOPICS,
  type DeviceStatus,
  type TopicSpec,
} from '@irrigation/contract';
import { z } from 'zod';
import type { CommandResult, Millis, SimulatedDevice } from './device.js';

export type Publish = (spec: TopicSpec, payload: object) => void;
export type Log = (message: string, data?: object) => void;

/** The topics the device subscribes to. */
export const COMMAND_TOPICS: readonly TopicSpec[] = [
  TOPICS.cmdOpen,
  TOPICS.cmdClose,
  TOPICS.cmdActive,
  TOPICS.cmdReport,
];

/** The Last Will: the broker publishes it when the device disappears. */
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
  private lastStateAt = 0;

  constructor(
    private readonly device: SimulatedDevice,
    private readonly millis: Millis,
    private readonly publish: Publish,
    private readonly log: Log,
  ) {}

  /** Undefined if the message is not a valid command. */
  private run(topic: string, payload: unknown): CommandResult | { outcome: 'report' } | undefined {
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
      case TOPICS.cmdReport.topic:
        return reportCommandSchema.safeParse(payload).success ? { outcome: 'report' } : undefined;
      default:
        return undefined;
    }
  }

  private publishState(): void {
    this.lastStateAt = this.millis();
    this.publish(TOPICS.state, this.device.state());
  }

  private isReportDue(): boolean {
    const elapsed = this.millis() - this.lastStateAt;
    return elapsed >= STATE_REPORT_INTERVAL_SEC * 1000 && this.device.anyOpen;
  }

  /**
   * Call once subscribed. Status goes first: the backend must know about a reboot before
   * it sees the taps that the reboot closed.
   */
  announce(): void {
    this.publish(TOPICS.status, this.device.status());
    this.publishState();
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
    if (result.outcome === 'report') this.announce();
    if (result.outcome === 'rejected') this.publish(TOPICS.eventRejected, result.rejection);
  }

  /** Call regularly: closes the taps whose time is up, and reports while any tap is open. */
  tick(): void {
    if (this.device.tick()) {
      this.log('time is up, tap closed');
      this.publishState();
    } else if (this.isReportDue()) {
      this.publishState();
    }
  }
}
