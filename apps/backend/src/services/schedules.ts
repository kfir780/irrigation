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
import { AppError } from '../errors.js';
import type { ScheduleRepository } from '../repositories/schedules.js';
import type { TapRepository } from '../repositories/taps.js';
import { unknownTap } from './taps.js';

export interface ScheduleServiceDeps {
  readonly taps: TapRepository;
  readonly schedules: ScheduleRepository;
  readonly clock: Clock;
}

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
export function createScheduleService({ taps, schedules, clock }: ScheduleServiceDeps) {
  function requireTap(tapId: TapId): void {
    if (!taps.find(tapId)) throw unknownTap(tapId);
  }

  /** Compares with enabled and disabled schedules, so enabling one never fails. */
  function requireNoOverlap(tapId: TapId, input: ScheduleInput, excludeId?: ScheduleId): void {
    const conflict = findOverlap(
      input,
      schedules.listByTap(tapId),
      excludeId === undefined ? {} : { excludeId },
    );
    if (conflict) throw scheduleOverlap(conflict);
  }

  return {
    list(): Schedule[] {
      return schedules.list();
    },

    create(tapId: TapId, input: ScheduleInput): Schedule {
      requireTap(tapId);
      requireNoOverlap(tapId, input);
      return schedules.create(tapId, input, clock.now());
    },

    replace(tapId: TapId, id: ScheduleId, input: ScheduleInput): Schedule {
      requireTap(tapId);
      if (!schedules.find(tapId, id)) throw scheduleNotFound(tapId, id);
      requireNoOverlap(tapId, input, id);
      const updated = schedules.update(tapId, id, input, clock.now());
      if (!updated) throw scheduleNotFound(tapId, id);
      return updated;
    },

    setEnabled(tapId: TapId, id: ScheduleId, enabled: boolean): Schedule {
      requireTap(tapId);
      const updated = schedules.update(tapId, id, { enabled }, clock.now());
      if (!updated) throw scheduleNotFound(tapId, id);
      return updated;
    },

    delete(tapId: TapId, id: ScheduleId): void {
      requireTap(tapId);
      if (!schedules.delete(tapId, id)) throw scheduleNotFound(tapId, id);
    },
  };
}

export type ScheduleService = ReturnType<typeof createScheduleService>;
