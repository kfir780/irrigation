import {
  ERROR_CODES,
  findOverlap,
  type Schedule,
  type ScheduleId,
  type ScheduleInput,
  type ScheduleOverlapError,
  type TapId,
} from '@irrigation/contract';
import type { Clock } from '../clock.js';
import type { ClockSync } from '../clock-sync.js';
import { AppError } from '../errors.js';
import type { ScheduleRepository } from '../repositories/schedules.js';
import type { TapRepository } from '../repositories/taps.js';
import { unknownTap } from './taps.js';

function scheduleNotFound(tapId: TapId, id: ScheduleId): AppError {
  return new AppError(
    404,
    ERROR_CODES.SCHEDULE_NOT_FOUND,
    `Tap ${String(tapId)} has no schedule ${String(id)}`,
  );
}

function scheduleOverlap({ id, days, startTime, durationSec }: Schedule): AppError {
  const details: ScheduleOverlapError['details'] = {
    conflictsWith: { id, days, startTime, durationSec },
  };
  return new AppError(
    409,
    ERROR_CODES.SCHEDULE_OVERLAP,
    `Overlaps schedule ${String(id)} of the same tap (${days.join(', ')} at ${startTime})`,
    details,
  );
}

/**
 * Schedule rules (DESIGN.md §2). Every method is synchronous, so nothing can
 * change the schedules between the overlap check and the write.
 */
export class ScheduleService {
  constructor(
    private readonly taps: TapRepository,
    private readonly schedules: ScheduleRepository,
    private readonly clock: Clock,
    private readonly clockSync: ClockSync,
  ) {}

  /**
   * Before every change. The scheduler compares `updatedAt` with the start of a run, so it
   * must not be saved with a wrong time.
   */
  private requireChangeable(tapId: TapId): void {
    if (!this.taps.find(tapId)) throw unknownTap(tapId);
    if (!this.clockSync.isSynced()) {
      throw new AppError(
        409,
        ERROR_CODES.CLOCK_NOT_SYNCED,
        'Schedules cannot be changed until the clock is synced',
      );
    }
  }

  list(): Schedule[] {
    return this.schedules.list();
  }

  create(tapId: TapId, input: ScheduleInput): Schedule {
    this.requireChangeable(tapId);
    this.requireNoOverlap(tapId, input);
    return this.schedules.create(tapId, input, this.clock.now());
  }

  replace(tapId: TapId, id: ScheduleId, input: ScheduleInput): Schedule {
    this.requireChangeable(tapId);
    if (!this.schedules.find(tapId, id)) throw scheduleNotFound(tapId, id);
    this.requireNoOverlap(tapId, input, id);
    const updated = this.schedules.update(tapId, id, input, this.clock.now());
    if (!updated) throw scheduleNotFound(tapId, id);
    return updated;
  }

  setEnabled(tapId: TapId, id: ScheduleId, enabled: boolean): Schedule {
    this.requireChangeable(tapId);
    const updated = this.schedules.update(tapId, id, { enabled }, this.clock.now());
    if (!updated) throw scheduleNotFound(tapId, id);
    return updated;
  }

  delete(tapId: TapId, id: ScheduleId): void {
    this.requireChangeable(tapId);
    if (!this.schedules.delete(tapId, id)) throw scheduleNotFound(tapId, id);
  }

  /** Compares with enabled and disabled schedules, so enabling one never fails. */
  private requireNoOverlap(tapId: TapId, input: ScheduleInput, excludeId?: ScheduleId): void {
    const conflict = findOverlap(
      input,
      this.schedules.listByTap(tapId),
      excludeId === undefined ? {} : { excludeId },
    );
    if (conflict) throw scheduleOverlap(conflict);
  }
}
