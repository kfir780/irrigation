import {
  activeCommandSchema,
  closeCommandSchema,
  openCommandSchema,
  reportCommandSchema,
  STATE_HEARTBEAT_INTERVAL_SEC,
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
  TOPICS.cmdTap,
  TOPICS.cmdActive,
  TOPICS.cmdReport,
];

export const ONLINE: DeviceStatus = { online: true };
/** Also the Last Will: the broker publishes it when the device disappears. */
export const OFFLINE: DeviceStatus = { online: false };

/** Without the contract's max: the device checks it itself, to answer DURATION_TOO_LONG. */
const receivedTapCommandSchema = z.discriminatedUnion('action', [
  openCommandSchema.extend({ durationSec: z.number().int().min(1) }),
  closeCommandSchema,
]);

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
      case TOPICS.cmdTap.topic: {
        const { data } = receivedTapCommandSchema.safeParse(payload);
        if (!data) return undefined;
        return data.action === 'open' ? this.device.open(data) : this.device.close(data);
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

  /** Every 30 seconds while a tap is open, and every 60 as a heartbeat otherwise (DESIGN.md §3). */
  private isReportDue(): boolean {
    const elapsed = this.millis() - this.lastStateAt;
    const intervalSec = this.device.anyOpen
      ? STATE_REPORT_INTERVAL_SEC
      : STATE_HEARTBEAT_INTERVAL_SEC;
    return elapsed >= intervalSec * 1000;
  }

  /** Call once subscribed. The backend must not depend on the order of the two. */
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
    if (result.outcome === 'report') this.announce();
    if (result.outcome === 'rejected') this.publish(TOPICS.eventRejected, result.rejection);
  }

  /** Call regularly: closes the taps whose time is up, and reports its state when due. */
  tick(): void {
    if (this.device.tick()) {
      this.log('time is up, tap closed');
      this.publishState();
    } else if (this.isReportDue()) {
      this.publishState();
    }
  }
}
