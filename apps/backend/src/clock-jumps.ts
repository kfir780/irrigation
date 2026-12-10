import type { FastifyBaseLogger } from 'fastify';
import type { Clock } from './clock.js';

/** NTP corrects up to 0.4 s slowly, without a jump. Anything larger is a jump. */
export const JUMP_TOLERANCE_MS = 250;
export const JUMP_CHECK_INTERVAL_MS = 1_000;

/**
 * Notices when the clock is set to another time (DESIGN.md §7), by comparing it with a
 * monotonic clock, which only counts the time that passes. An end time from before a jump
 * is wrong, so check() comes before every use of one.
 */
export class ClockJumps {
  private offsetMs: number;
  private timer: NodeJS.Timeout | undefined;
  private readonly listeners: ((jumpMs: number) => void)[] = [];

  constructor(
    private readonly clock: Clock,
    private readonly monotonicMs: () => number,
    private readonly log: FastifyBaseLogger,
  ) {
    this.offsetMs = clock.now().getTime() - monotonicMs();
  }

  /** Called inside check(), with how far the clock moved: negative if it went back. */
  onJump(listener: (jumpMs: number) => void): void {
    this.listeners.push(listener);
  }

  /** Handles a jump, if there was one, and returns the current time. */
  check(): Date {
    const now = this.clock.now();
    const offsetMs = now.getTime() - this.monotonicMs();
    const jumpMs = Math.round(offsetMs - this.offsetMs);
    if (Math.abs(jumpMs) > JUMP_TOLERANCE_MS) {
      this.offsetMs = offsetMs;
      this.log.warn({ jumpMs }, 'the clock jumped');
      for (const listener of this.listeners) listener(jumpMs);
    }
    return now;
  }

  /** Also checks when nothing else happens, so browsers do not keep a wrong end time. */
  start(): void {
    this.timer = setInterval(() => {
      this.check();
    }, JUMP_CHECK_INTERVAL_MS);
  }

  stop(): void {
    clearInterval(this.timer);
  }
}
