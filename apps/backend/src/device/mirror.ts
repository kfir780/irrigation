import type { BootId, DeviceState, DeviceStatus, ResetReason, TapId } from '@irrigation/contract';
import type { Clock } from '../clock.js';

export interface MirroredTap {
  readonly tapId: TapId;
  readonly open: boolean;
  /** Undefined for a closed tap, or if the time left is not known (see updateState). */
  readonly endsAt: Date | undefined;
}

export interface DeviceBoot {
  readonly bootId: BootId;
  readonly at: Date;
  readonly resetReason: ResetReason;
}

export interface DeviceSnapshot {
  readonly online: boolean;
  /** Undefined until the device has reported its state. */
  readonly active: boolean | undefined;
  readonly taps: readonly MirroredTap[];
  /** The device's last boot. Undefined if not known (see updateState). */
  readonly boot: DeviceBoot | undefined;
}

/** What the ESP32 last reported. Only its messages change it, never our own commands. */
export class DeviceMirror {
  private online = false;
  /** No fresh state arrived in time (DESIGN.md §4, Liveness). Only a fresh state ends it. */
  private silent = false;
  private active: boolean | undefined;
  private taps: readonly MirroredTap[] = [];
  private boot: DeviceBoot | undefined;

  constructor(private readonly clock: Clock) {}

  updateStatus({ online }: DeviceStatus): void {
    this.online = online;
  }

  /**
   * `retained` means the broker stored this state earlier. Its remainingSec and uptimeSec
   * count from that unknown moment, not from now, so they cannot give an end or boot time.
   */
  updateState(state: DeviceState, retained: boolean): void {
    const { bootId, uptimeSec, resetReason, active, taps } = state;
    const now = this.clock.now().getTime();
    if (!retained) this.silent = false;
    this.active = active;
    this.boot = retained
      ? undefined
      : { bootId, at: new Date(now - uptimeSec * 1000), resetReason };
    this.taps = taps.map(({ tapId, open, remainingSec }) => ({
      tapId,
      open,
      endsAt:
        open && !retained && remainingSec !== undefined
          ? new Date(now + remainingSec * 1000)
          : undefined,
    }));
  }

  /**
   * The end times and the boot are unknown until a fresh state arrives. Also for when the
   * clock jumps, since they were calculated with the old time.
   */
  forgetTimes(): void {
    this.boot = undefined;
    this.taps = this.taps.map((tap) => ({ ...tap, endsAt: undefined }));
  }

  /**
   * Without the broker we cannot reach the device, so it counts as offline. Its taps may
   * change or it may restart meanwhile, so we no longer know its times.
   */
  brokerLost(): void {
    this.online = false;
    this.forgetTimes();
  }

  /**
   * No fresh state arrived in time: offline, whatever the retained status says, until a fresh
   * state arrives. Its taps may change meanwhile, so we no longer know its times.
   */
  markSilent(): void {
    this.silent = true;
    this.forgetTimes();
  }

  isSilent(): boolean {
    return this.silent;
  }

  snapshot(): DeviceSnapshot {
    return {
      online: this.online && !this.silent,
      active: this.active,
      taps: this.taps,
      boot: this.boot,
    };
  }
}
