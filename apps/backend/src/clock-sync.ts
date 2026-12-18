import type { FastifyBaseLogger } from 'fastify';

export const CLOCK_CHECK_INTERVAL_MS = 5_000;
/** While waiting, the warning is repeated this often, so it is not lost among other log lines. */
export const CLOCK_WAIT_REMINDER_MS = 10 * 60_000;

/**
 * Whether the computer's clock can be trusted (DESIGN.md §7). The Pi has no battery for its
 * clock, so after a power cut the time is wrong until it is corrected from the internet.
 */
export class ClockSync {
  private synced = false;
  private timer: NodeJS.Timeout | undefined;
  private waitedMs = 0;
  private readonly listeners: (() => void)[] = [];

  /** `waitingFor` says in the log what the check waits for, e.g. which file. */
  constructor(
    private readonly check: () => boolean,
    private readonly log: FastifyBaseLogger,
    private readonly waitingFor = 'the clock check',
  ) {}

  private warnWaiting(): void {
    this.log.warn(
      { waitingFor: this.waitingFor, waitedSec: this.waitedMs / 1000 },
      'waiting for the clock to be synced: schedules do not run and cannot be changed',
    );
  }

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
    this.waitedMs += CLOCK_CHECK_INTERVAL_MS;
    if (!this.check()) {
      if (this.waitedMs % CLOCK_WAIT_REMINDER_MS === 0) this.warnWaiting();
      return;
    }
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
    this.warnWaiting();
    this.timer = setInterval(() => {
      this.checkAgain();
    }, CLOCK_CHECK_INTERVAL_MS);
  }

  stop(): void {
    clearInterval(this.timer);
  }
}
