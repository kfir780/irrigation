import {
  commandRejectionSchema,
  deviceStateSchema,
  deviceStatusSchema,
  TOPICS,
  type ActiveCommand,
  type CloseCommand,
  type CommandId,
  type CommandRejection,
  type OpenCommand,
  type ReportCommand,
  type TapId,
  type TopicSpec,
} from '@irrigation/contract';
import type { FastifyBaseLogger } from 'fastify';
import type { SystemRepository } from '../repositories/system.js';
import type { DeviceMirror } from './mirror.js';
import type { Transport } from './transport.js';

/** The topics the backend listens to (ESP32 → Pi, DESIGN.md §4). */
const DEVICE_TOPICS: readonly TopicSpec[] = [TOPICS.state, TOPICS.status, TOPICS.eventRejected];

/** Hears about the device's messages, after the mirror is updated. */
export interface DeviceListener {
  /** The device reported its state or status, or the broker was lost. */
  stateChanged(): void;
  commandRejected(rejection: CommandRejection): void;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined; // Fails every schema, so it is logged as invalid.
  }
}

/** Talks to the ESP32: keeps the mirror up to date and sends commands. */
export class DeviceGateway {
  private readonly listeners: DeviceListener[] = [];

  constructor(
    private readonly transport: Transport,
    private readonly mirror: DeviceMirror,
    private readonly system: SystemRepository,
    private readonly newCommandId: () => CommandId,
    private readonly log: FastifyBaseLogger,
  ) {}

  /** Returns the command's id, or undefined if it was not sent. */
  private publishCommand(
    spec: TopicSpec,
    command: { readonly commandId: CommandId },
  ): CommandId | undefined {
    const sent = this.transport.publish(spec, command);
    const fields = { topic: spec.topic, ...command };
    if (sent) this.log.info(fields, 'command published');
    else this.log.warn(fields, 'command not published: no broker');
    return sent ? command.commandId : undefined;
  }

  /** The retained state has an outdated remainingSec, so ask for a fresh one (DESIGN.md §4). */
  private requestReport(): void {
    const command: ReportCommand = { commandId: this.newCommandId() };
    this.publishCommand(TOPICS.cmdReport, command);
  }

  private notifyStateChanged(): void {
    for (const listener of this.listeners) listener.stateChanged();
  }

  /** Returns false if the message does not follow the contract. */
  private handle(topic: string, payload: unknown, retained: boolean): boolean {
    switch (topic) {
      case TOPICS.state.topic: {
        const { data } = deviceStateSchema.safeParse(payload);
        if (!data) return false;
        this.mirror.updateState(data, retained);
        this.log.info({ state: data, retained }, 'device state received');
        this.notifyStateChanged();
        return true;
      }
      case TOPICS.status.topic: {
        const { data } = deviceStatusSchema.safeParse(payload);
        if (!data) return false;
        this.mirror.updateStatus(data);
        this.log.info({ online: data.online, retained }, 'device status received');
        this.notifyStateChanged();
        return true;
      }
      case TOPICS.eventRejected.topic: {
        const { data } = commandRejectionSchema.safeParse(payload);
        if (!data) return false;
        this.log.warn(data, 'command rejected by the device');
        for (const listener of this.listeners) listener.commandRejected(data);
        return true;
      }
      default:
        return false;
    }
  }

  addListener(listener: DeviceListener): void {
    this.listeners.push(listener);
  }

  /** Sets the tap's time left to durationSec, also if that is shorter than now. */
  sendOpen(tapId: TapId, durationSec: number): CommandId | undefined {
    const command: OpenCommand = { commandId: this.newCommandId(), tapId, durationSec };
    return this.publishCommand(TOPICS.cmdOpen, command);
  }

  sendClose(tapId: TapId): CommandId | undefined {
    const command: CloseCommand = { commandId: this.newCommandId(), tapId };
    return this.publishCommand(TOPICS.cmdClose, command);
  }

  /** The saved mode, retained. Also sent on every connect, to correct a broker that lost it. */
  sendActive(): CommandId | undefined {
    const command: ActiveCommand = {
      commandId: this.newCommandId(),
      active: this.system.isActive(),
    };
    return this.publishCommand(TOPICS.cmdActive, command);
  }

  start(): void {
    this.transport.start(DEVICE_TOPICS, {
      connected: () => {
        this.sendActive();
        this.requestReport();
      },
      disconnected: () => {
        this.mirror.brokerLost();
        this.notifyStateChanged();
      },
      message: (topic, text, retained) => {
        if (!this.handle(topic, parseJson(text), retained)) {
          this.log.warn({ topic, text }, 'ignored invalid device message');
        }
      },
    });
  }
}
