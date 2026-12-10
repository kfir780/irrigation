import {
  commandRejectionSchema,
  deviceStateSchema,
  deviceStatusSchema,
  TOPICS,
  type ActiveCommand,
  type CommandId,
  type TopicSpec,
} from '@irrigation/contract';
import type { FastifyBaseLogger } from 'fastify';
import type { SystemRepository } from '../repositories/system.js';
import type { DeviceMirror } from './mirror.js';
import type { Transport } from './transport.js';

/** The topics the backend listens to (ESP32 → Pi, DESIGN.md §4). */
const DEVICE_TOPICS: readonly TopicSpec[] = [TOPICS.state, TOPICS.status, TOPICS.eventRejected];

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined; // Fails every schema, so it is logged as invalid.
  }
}

/** Talks to the ESP32: keeps the mirror up to date and sends commands. */
export class DeviceGateway {
  constructor(
    private readonly transport: Transport,
    private readonly mirror: DeviceMirror,
    private readonly system: SystemRepository,
    private readonly newCommandId: () => CommandId,
    private readonly log: FastifyBaseLogger,
  ) {}

  /** The saved mode, retained, so a broker that lost it is corrected (DESIGN.md §4). */
  private publishActive(): void {
    const { topic } = TOPICS.cmdActive;
    const command: ActiveCommand = {
      commandId: this.newCommandId(),
      active: this.system.isActive(),
    };
    if (this.transport.publish(TOPICS.cmdActive, command)) {
      this.log.info({ topic, ...command }, 'command published');
    } else {
      this.log.warn({ topic, ...command }, 'command not published: no broker');
    }
  }

  /** Returns false if the message does not follow the contract. */
  private handle(topic: string, payload: unknown, retained: boolean): boolean {
    switch (topic) {
      case TOPICS.state.topic: {
        const { data } = deviceStateSchema.safeParse(payload);
        if (!data) return false;
        this.mirror.updateState(data, retained);
        this.log.info({ state: data, retained }, 'device state received');
        return true;
      }
      case TOPICS.status.topic: {
        const { data } = deviceStatusSchema.safeParse(payload);
        if (!data) return false;
        this.mirror.updateStatus(data);
        this.log.info({ online: data.online, retained }, 'device status received');
        return true;
      }
      case TOPICS.eventRejected.topic: {
        const { data } = commandRejectionSchema.safeParse(payload);
        if (!data) return false;
        this.log.warn(data, 'command rejected by the device');
        return true;
      }
      default:
        return false;
    }
  }

  start(): void {
    this.transport.start(DEVICE_TOPICS, {
      connected: () => {
        this.publishActive();
      },
      disconnected: () => {
        this.mirror.brokerLost();
      },
      message: (topic, text, retained) => {
        if (!this.handle(topic, parseJson(text), retained)) {
          this.log.warn({ topic, text }, 'ignored invalid device message');
        }
      },
    });
  }
}
