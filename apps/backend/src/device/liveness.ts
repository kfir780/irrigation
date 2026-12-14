import { DEVICE_SILENCE_TIMEOUT_SEC, REPORT_TIMEOUT_SEC } from '@irrigation/contract';

/** Why the device counts as silent. */
export type SilenceReason = 'REPORT_TIMEOUT' | 'HEARTBEAT_TIMEOUT';

/**
 * Notices when the ESP32 stops sending fresh states (DESIGN.md §4, Liveness). Two timers
 * rather than times, so a jump of the computer's clock cannot set them off or hold them back:
 * one for the answer to a `cmd/report`, one for the heartbeat. Whichever fires first counts.
 */
export class DeviceLiveness {
  private reportTimer: NodeJS.Timeout | undefined;
  private silenceTimer: NodeJS.Timeout | undefined;
  private readonly listeners: ((reason: SilenceReason) => void)[] = [];

  private silent(reason: SilenceReason): void {
    this.stop();
    for (const listener of this.listeners) listener(reason);
  }

  /** Called when no fresh state arrived in time. */
  onSilent(listener: (reason: SilenceReason) => void): void {
    this.listeners.push(listener);
  }

  /** A `cmd/report` was sent: a fresh state must answer it soon. */
  expectReport(): void {
    // An earlier report still waiting keeps its own, earlier deadline.
    this.reportTimer ??= setTimeout(() => {
      this.silent('REPORT_TIMEOUT');
    }, REPORT_TIMEOUT_SEC * 1000);
  }

  /** A fresh (not retained) state arrived. */
  stateReceived(): void {
    clearTimeout(this.reportTimer);
    this.reportTimer = undefined;
    clearTimeout(this.silenceTimer);
    this.silenceTimer = setTimeout(() => {
      this.silent('HEARTBEAT_TIMEOUT');
    }, DEVICE_SILENCE_TIMEOUT_SEC * 1000);
  }

  /** Without the broker nothing can arrive; the device is offline then anyway. */
  stop(): void {
    clearTimeout(this.reportTimer);
    clearTimeout(this.silenceTimer);
    this.reportTimer = undefined;
    this.silenceTimer = undefined;
  }
}
