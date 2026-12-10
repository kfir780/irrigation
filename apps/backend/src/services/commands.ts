import {
  COMMAND_MAX_DURATION_SEC,
  ERROR_CODES,
  type CommandId,
  type TapId,
} from '@irrigation/contract';
import type { Clock } from '../clock.js';
import type { DeviceGateway } from '../device/gateway.js';
import type { DeviceMirror, MirroredTap } from '../device/mirror.js';
import { AppError } from '../errors.js';
import type { EventRepository } from '../repositories/events.js';
import type { SystemRepository } from '../repositories/system.js';
import type { TapRepository } from '../repositories/taps.js';
import { unknownTap } from './taps.js';

function deviceOffline(message = 'The irrigation device is offline'): AppError {
  return new AppError(409, ERROR_CODES.DEVICE_OFFLINE, message);
}

/**
 * Manual commands (DESIGN.md §2 and §5). Each method returns the id of the command it sent.
 * The result arrives later, when the ESP32 reports its state or rejects the command.
 */
export class CommandService {
  constructor(
    private readonly taps: TapRepository,
    private readonly system: SystemRepository,
    private readonly events: EventRepository,
    private readonly mirror: DeviceMirror,
    private readonly gateway: DeviceGateway,
    private readonly clock: Clock,
  ) {}

  private requireTap(tapId: TapId): void {
    if (!this.taps.find(tapId)) throw unknownTap(tapId);
  }

  private requireOnline(): void {
    if (!this.mirror.snapshot().online) throw deviceOffline();
  }

  private requireSent(commandId: CommandId | undefined): CommandId {
    if (commandId === undefined) throw deviceOffline();
    return commandId;
  }

  /** An open replaces the time left on the device, so never send less than what is left. */
  private extendedDuration({ endsAt }: MirroredTap, durationSec: number): number {
    if (!endsAt) throw deviceOffline('The irrigation device has not reported its time left yet');
    const leftSec = Math.ceil((endsAt.getTime() - this.clock.now().getTime()) / 1000);
    return Math.min(Math.max(durationSec, leftSec), COMMAND_MAX_DURATION_SEC);
  }

  open(tapId: TapId, durationSec: number): CommandId {
    this.requireTap(tapId);
    this.requireOnline();
    if (!this.system.isActive()) {
      throw new AppError(409, ERROR_CODES.SYSTEM_INACTIVE, 'The system is inactive');
    }

    const tap = this.mirror.snapshot().taps.find((reported) => reported.tapId === tapId);
    if (!tap?.open) return this.requireSent(this.gateway.sendOpen(tapId, durationSec));

    // The event log knows who opened the tap, also after a backend restart.
    if (this.events.findLastOpened(tapId)?.source === 'schedule') {
      throw new AppError(
        409,
        ERROR_CODES.TAP_RUNNING_FROM_SCHEDULE,
        `Tap ${String(tapId)} is running from a schedule`,
      );
    }
    return this.requireSent(this.gateway.sendOpen(tapId, this.extendedDuration(tap, durationSec)));
  }

  /** Allowed in any mode and for a tap that is already closed: closing is always safe. */
  close(tapId: TapId): CommandId {
    this.requireTap(tapId);
    this.requireOnline();
    return this.requireSent(this.gateway.sendClose(tapId));
  }

  /**
   * Saved before it is sent: after a crash in between, the next broker connect sends the
   * saved mode. If it cannot be sent, the old mode is kept.
   */
  setActive(active: boolean): CommandId {
    this.requireOnline();
    const previous = this.system.isActive();
    this.system.setActive(active);
    const commandId = this.gateway.sendActive();
    if (commandId === undefined) this.system.setActive(previous);
    return this.requireSent(commandId);
  }
}
