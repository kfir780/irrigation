import { ERROR_CODES, type CommandId, type TapId } from '@irrigation/contract';
import type { DeviceGateway } from '../device/gateway.js';
import type { DeviceMirror } from '../device/mirror.js';
import { AppError } from '../errors.js';
import type { SystemRepository } from '../repositories/system.js';
import type { TapRepository } from '../repositories/taps.js';
import type { TapOpener } from './tap-opener.js';
import { unknownTap } from './taps.js';

function deviceOffline(): AppError {
  return new AppError(409, ERROR_CODES.DEVICE_OFFLINE, 'The irrigation device is offline');
}

/**
 * Manual commands (DESIGN.md §2 and §5). Each method returns the id of the command it sent.
 * The result arrives later, when the ESP32 reports its state or rejects the command.
 */
export class CommandService {
  constructor(
    private readonly taps: TapRepository,
    private readonly system: SystemRepository,
    private readonly mirror: DeviceMirror,
    private readonly gateway: DeviceGateway,
    private readonly opener: TapOpener,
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

  open(tapId: TapId, durationSec: number): CommandId {
    this.requireTap(tapId);
    this.requireOnline();
    if (!this.system.isActive()) {
      throw new AppError(409, ERROR_CODES.SYSTEM_INACTIVE, 'The system is inactive');
    }

    const tap = this.opener.expected(tapId);
    if (tap.fromSchedule) {
      throw new AppError(
        409,
        ERROR_CODES.TAP_RUNNING_FROM_SCHEDULE,
        `Tap ${String(tapId)} is running from a schedule`,
      );
    }
    if (tap.open && !tap.endsAt) {
      throw new AppError(
        409,
        ERROR_CODES.TAP_STATE_UNKNOWN,
        `The time left of tap ${String(tapId)} is being updated, try again in a moment`,
      );
    }
    return this.requireSent(this.opener.open(tapId, durationSec));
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
