import {
  commandRejectionSchema,
  deviceStateSchema,
  deviceStatusSchema,
  TOPICS,
  type ActiveCommand,
  type CommandId,
  type CommandRejection,
  type ReportCommand,
  type TapCommand,
  type TapId,
  type TopicSpec,
} from '@irrigation/contract';
import type { FastifyBaseLogger } from 'fastify';
import type { ClockJumps } from '../clock-jumps.js';
import type { SystemRepository } from '../repositories/system.js';
import type { DeviceLiveness, SilenceReason } from './liveness.js';
import type { DeviceMirror } from './mirror.js';
import type { ScheduleRun, SentCommands } from './sent-commands.js';
import type { Transport } from './transport.js';

/** The topics the backend listens to (ESP32 → Pi, DESIGN.md §4). */
export const DEVICE_TOPICS: readonly TopicSpec[] = [
  TOPICS.state,
  TOPICS.status,
  TOPICS.eventRejected,
];

export interface RejectedCommand extends CommandRejection {
  /** Undefined if it is not a recent command of ours. */
  readonly tapId: TapId | undefined;
  /** Undefined for a manual command. */
  readonly run: ScheduleRun | undefined;
}

/** Hears about the device's messages, after the mirror is updated. */
export interface DeviceListener {
  /**
   * The device reported its state just now; a retained state does not count, since it can
   * be old. Every listener hears this before any hears stateChanged().
   */
  stateReported?(): void;
  /** The device reported its state or status, or the broker was lost. */
  stateChanged?(): void;
  /** Connected to the broker, also after every reconnect. The device was not heard yet. */
  brokerConnected?(): void;
  /** Called before the stateChanged() that the same loss causes. */
  brokerLost?(): void;
  commandRejected?(rejected: RejectedCommand): void;
  /** The computer's clock jumped, so every end time from before is wrong. */
  clockJumped?(): void;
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
  private brokerConnected = false;

  constructor(
    private readonly transport: Transport,
    private readonly mirror: DeviceMirror,
    private readonly system: SystemRepository,
    readonly sent: SentCommands,
    private readonly clockJumps: ClockJumps,
    private readonly liveness: DeviceLiveness,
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

  private publishTapCommand(command: TapCommand, run?: ScheduleRun): CommandId | undefined {
    const commandId = this.publishCommand(TOPICS.cmdTap, command);
    if (commandId !== undefined) {
      this.sent.add(command, this.mirror.snapshot().boot?.bootId, run);
    }
    return commandId;
  }

  /**
   * Asks for a fresh state (DESIGN.md §4): the retained one has an outdated remainingSec, and
   * end times are wrong after the clock jumps. Also a liveness check.
   */
  private requestReport(): void {
    const command: ReportCommand = { commandId: this.newCommandId() };
    if (this.publishCommand(TOPICS.cmdReport, command) !== undefined) {
      this.liveness.expectReport();
    }
  }

  /** A failing listener (e.g. disk full) must not stop the others, or the control of the taps. */
  private notify(call: (listener: DeviceListener) => void): void {
    for (const listener of this.listeners) {
      try {
        call(listener);
      } catch (error) {
        this.log.error({ err: error }, 'handling a device message failed');
      }
    }
  }

  private notifyStateChanged(): void {
    this.notify((listener) => listener.stateChanged?.());
  }

  private handleSilence(reason: SilenceReason): void {
    this.mirror.markSilent();
    this.log.warn({ reason }, 'device silent: no fresh state in time, so it counts as offline');
    this.notifyStateChanged();
  }

  private handleClockJump(jumpMs: number): void {
    this.mirror.forgetTimes();
    this.sent.clockJumped(jumpMs);
    this.notify((listener) => listener.clockJumped?.());
    this.notifyStateChanged();
    this.requestReport();
  }

  /** Returns false if the message does not follow the contract. */
  private handle(topic: string, payload: unknown, retained: boolean): boolean {
    switch (topic) {
      case TOPICS.state.topic: {
        const { data } = deviceStateSchema.safeParse(payload);
        if (!data) return false;
        const wasSilent = this.mirror.isSilent();
        this.mirror.updateState(data, retained);
        this.log.info({ state: data, retained }, 'device state received');
        if (!retained) {
          this.liveness.stateReceived();
          if (wasSilent) this.log.info('device reporting again after being silent');
          this.notify((listener) => listener.stateReported?.());
        }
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
        const sent = this.sent.reject(data.commandId);
        const rejected = { ...data, tapId: sent?.tapId, run: sent?.run };
        this.log.warn(rejected, 'command rejected by the device');
        this.notify((listener) => listener.commandRejected?.(rejected));
        return true;
      }
      default:
        return false;
    }
  }

  isBrokerConnected(): boolean {
    return this.brokerConnected;
  }

  addListener(listener: DeviceListener): void {
    this.listeners.push(listener);
  }

  /**
   * Sets the tap's time left to durationSec, also if that is shorter than now. Use
   * TapOpener, which prevents that.
   */
  sendOpen(tapId: TapId, durationSec: number, run?: ScheduleRun): CommandId | undefined {
    const commandId = this.newCommandId();
    return this.publishTapCommand({ commandId, action: 'open', tapId, durationSec }, run);
  }

  sendClose(tapId: TapId): CommandId | undefined {
    return this.publishTapCommand({ commandId: this.newCommandId(), action: 'close', tapId });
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
    this.clockJumps.onJump((jumpMs) => {
      this.handleClockJump(jumpMs);
    });
    this.liveness.onSilent((reason) => {
      this.handleSilence(reason);
    });
    this.transport.start(DEVICE_TOPICS, {
      connected: () => {
        this.brokerConnected = true;
        this.sendActive();
        this.requestReport();
        this.notify((listener) => listener.brokerConnected?.());
      },
      disconnected: () => {
        this.brokerConnected = false;
        this.liveness.stop();
        this.mirror.brokerLost();
        this.notify((listener) => listener.brokerLost?.());
        this.notifyStateChanged();
      },
      message: (topic, text, retained) => {
        this.clockJumps.check();
        if (!this.handle(topic, parseJson(text), retained)) {
          this.log.warn({ topic, text }, 'ignored invalid device message');
        }
      },
    });
  }

  /** Stops the liveness timers. The transport is stopped by its owner. */
  stop(): void {
    this.liveness.stop();
  }
}
