import type { FastifyBaseLogger } from 'fastify';

export const CLOCK_CHECK_INTERVAL_MS = 5_000;

/**
 * Whether the computer's clock can be trusted (DESIGN.md §7). The Pi has no battery for its
 * clock, so after a power cut the time is wrong until it is corrected from the internet.
 */
export class ClockSync {
  private synced = false;
  private timer: NodeJS.Timeout | undefined;
  private readonly listeners: (() => void)[] = [];

  constructor(
    private readonly check: () => boolean,
    private readonly log: FastifyBaseLogger,
  ) {}

  private notify(): void {
    for (const listener of this.listeners) {
      try {
        listener();
      } catch (error) {
        this.log.error({ err: error }, 'handling the clock sync failed');
      }
    }
  }

  private checkAgain(): void {
    if (!this.check()) return;
    this.stop();
    this.synced = true;
    this.log.info('clock synced');
    this.notify();
  }

  /**
   * Once true, it stays true until the backend restarts: the clock stays good enough without
   * internet, and the container can lose sight of the file if the time service restarts.
   */
  isSynced(): boolean {
    return this.synced;
  }

  /** Called when the clock gets synced after start(), so the time may have just jumped. */
  onSynced(listener: () => void): void {
    this.listeners.push(listener);
  }

  start(): void {
    this.synced = this.check();
    if (this.synced) return;
    this.log.warn('waiting for the clock to be synced: schedules do not run and cannot be changed');
    this.timer = setInterval(() => {
      this.checkAgain();
    }, CLOCK_CHECK_INTERVAL_MS);
  }

  stop(): void {
    clearInterval(this.timer);
  }
}
