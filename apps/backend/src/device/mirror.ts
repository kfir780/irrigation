import type { DeviceState, DeviceStatus, TapId } from '@irrigation/contract';
import type { Clock } from '../clock.js';

export interface MirroredTap {
  readonly tapId: TapId;
  readonly open: boolean;
  /** Undefined for a closed tap, or if the time left is not known (see updateState). */
  readonly endsAt: Date | undefined;
}

export interface DeviceSnapshot {
  readonly online: boolean;
  /** Undefined until the device has reported its state. */
  readonly active: boolean | undefined;
  readonly taps: readonly MirroredTap[];
}

/** What the ESP32 last reported. Only its messages change it, never our own commands. */
export class DeviceMirror {
  private online = false;
  private active: boolean | undefined;
  private taps: readonly MirroredTap[] = [];

  constructor(private readonly clock: Clock) {}

  updateStatus({ online }: DeviceStatus): void {
    this.online = online;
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
   * change meanwhile, so the end times are unknown until a fresh state arrives.
   */
  brokerLost(): void {
    this.online = false;
    this.taps = this.taps.map((tap) => ({ ...tap, endsAt: undefined }));
  }

  snapshot(): DeviceSnapshot {
    return { online: this.online, active: this.active, taps: this.taps };
  }
}
