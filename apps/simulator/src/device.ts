import {
  COMMAND_MAX_DURATION_SEC,
  REJECTION_REASONS,
  type ActiveCommand,
  type BootId,
  type CloseCommand,
  type CommandRejection,
  type DeviceState,
  type OpenCommand,
  type RejectionReason,
  type ResetReason,
  type TapId,
} from '@irrigation/contract';

/** Milliseconds since some fixed moment, like millis() on the ESP32. Not wall-clock time. */
export type Millis = () => number;

/** What a command did, so the caller knows whether to publish state or a rejection. */
export type CommandResult =
  | { readonly outcome: 'changed' }
  | { readonly outcome: 'unchanged' }
  | { readonly outcome: 'rejected'; readonly rejection: CommandRejection };

const CHANGED: CommandResult = { outcome: 'changed' };
const UNCHANGED: CommandResult = { outcome: 'unchanged' };

function rejected(commandId: string, reason: RejectionReason): CommandResult {
  return { outcome: 'rejected', rejection: { commandId, reason } };
}

/**
 * The ESP32's behavior (DESIGN.md §3 and §4) without MQTT or hardware.
 * It starts no timers of its own: call tick() regularly, like the firmware's loop().
 */
export class SimulatedDevice {
  /** Open taps only, with the millis at which each one closes. */
  private readonly closesAt = new Map<TapId, number>();
  private bootId: BootId;
  private bootedAt: number;

  /**
   * `active` is the flag stored in flash; a device that never received one is inactive.
   * Tests can lower `maxDurationSec`, so the device rejects an open the backend accepted.
   */
  constructor(
    private readonly tapIds: readonly TapId[],
    private readonly millis: Millis,
    private readonly newBootId: () => BootId,
    private active = false,
    private resetReason: ResetReason = 'POWER_ON',
    private readonly maxDurationSec = COMMAND_MAX_DURATION_SEC,
  ) {
    this.bootId = newBootId();
    this.bootedAt = millis();
  }

  /** Sets the tap's remaining time to durationSec, also if it is already open. */
  open({ commandId, tapId, durationSec }: Omit<OpenCommand, 'action'>): CommandResult {
    if (!this.tapIds.includes(tapId)) return rejected(commandId, REJECTION_REASONS.UNKNOWN_TAP);
    if (durationSec > this.maxDurationSec) {
      return rejected(commandId, REJECTION_REASONS.DURATION_TOO_LONG);
    }
    if (!this.active) return rejected(commandId, REJECTION_REASONS.SYSTEM_INACTIVE);

    this.closesAt.set(tapId, this.millis() + durationSec * 1000);
    return CHANGED;
  }

  close({ commandId, tapId }: Omit<CloseCommand, 'action'>): CommandResult {
    if (!this.tapIds.includes(tapId)) return rejected(commandId, REJECTION_REASONS.UNKNOWN_TAP);
    return this.closesAt.delete(tapId) ? CHANGED : UNCHANGED;
  }

  /** Going inactive closes every tap immediately. */
  setActive({ active }: ActiveCommand): CommandResult {
    if (active === this.active) return UNCHANGED;
    this.active = active;
    if (!active) this.closesAt.clear();
    return CHANGED;
  }

  /** Closes the taps whose time is up. Returns whether any closed. */
  tick(): boolean {
    const now = this.millis();
    let changed = false;
    for (const [tapId, closesAt] of this.closesAt) {
      if (closesAt <= now) {
        this.closesAt.delete(tapId);
        changed = true;
      }
    }
    return changed;
  }

  /** Fail closed: every tap closes and its timer is lost. The active flag is in flash, so it stays. */
  reboot(resetReason: ResetReason): void {
    this.closesAt.clear();
    this.resetReason = resetReason;
    this.bootId = this.newBootId();
    this.bootedAt = this.millis();
  }

  get anyOpen(): boolean {
    return this.closesAt.size > 0;
  }

  /** Derived, never commanded: open while the system is active and any zone tap is open. */
  get mainOpen(): boolean {
    return this.active && this.anyOpen;
  }

  /** The `irrigation/state` payload: always every zone tap, never the main tap. */
  state(): DeviceState {
    const now = this.millis();
    return {
      bootId: this.bootId,
      uptimeSec: Math.floor((now - this.bootedAt) / 1000),
      resetReason: this.resetReason,
      active: this.active,
      taps: this.tapIds.map((tapId) => {
        const closesAt = this.closesAt.get(tapId);
        if (closesAt === undefined) return { tapId, open: false };
        const remainingSec = Math.max(0, Math.ceil((closesAt - now) / 1000));
        return { tapId, open: true, remainingSec };
      }),
    };
  }
}
