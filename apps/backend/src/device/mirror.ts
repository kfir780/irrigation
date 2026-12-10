import type { DeviceState, DeviceStatus, ResetReason, TapId } from '@irrigation/contract';
import type { Clock } from '../clock.js';

export interface MirroredTap {
  readonly tapId: TapId;
  readonly open: boolean;
  /** Undefined for a closed tap, or if the time left is not known (see updateState). */
  readonly endsAt: Date | undefined;
}

export interface DeviceBoot {
  readonly at: Date;
  readonly resetReason: ResetReason;
}

export interface DeviceSnapshot {
  readonly online: boolean;
  /** Undefined until the device has reported its state. */
  readonly active: boolean | undefined;
  readonly taps: readonly MirroredTap[];
  /** The device's last boot. Undefined until it reports a fresh status after a connect. */
  readonly boot: DeviceBoot | undefined;
}

/** What the ESP32 last reported. Only its messages change it, never our own commands. */
export class DeviceMirror {
  private online = false;
  private active: boolean | undefined;
  private taps: readonly MirroredTap[] = [];
  private boot: DeviceBoot | undefined;

  constructor(private readonly clock: Clock) {}

  /** A retained uptimeSec is as outdated as a retained remainingSec (see updateState). */
  updateStatus(status: DeviceStatus, retained: boolean): void {
    this.online = status.online;
    if (!status.online) {
      this.boot = undefined;
    } else if (!retained) {
      const at = new Date(this.clock.now().getTime() - status.uptimeSec * 1000);
      this.boot = { at, resetReason: status.resetReason };
    }
  }

  /**
   * `retained` means the broker stored this state earlier. Its remainingSec counts
   * from that unknown moment, not from now, so it cannot give an end time.
   */
  updateState({ active, taps }: DeviceState, retained: boolean): void {
    const now = this.clock.now().getTime();
    this.active = active;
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
   * Without the broker we cannot reach the device, so it counts as offline. Its taps may
   * change or it may reboot meanwhile, so the end times and the boot are unknown until it
   * reports again.
   */
  brokerLost(): void {
    this.online = false;
    this.boot = undefined;
    this.taps = this.taps.map((tap) => ({ ...tap, endsAt: undefined }));
  }

  snapshot(): DeviceSnapshot {
    return { online: this.online, active: this.active, taps: this.taps, boot: this.boot };
  }
}
