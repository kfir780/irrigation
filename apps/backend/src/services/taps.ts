import { ERROR_CODES, type Tap, type TapId } from '@irrigation/contract';
import { AppError } from '../errors.js';
import type { TapRepository } from '../repositories/taps.js';

export interface TapServiceDeps {
  readonly taps: TapRepository;
}

export function unknownTap(id: TapId): AppError {
  return new AppError(400, ERROR_CODES.UNKNOWN_TAP, `Tap ${String(id)} does not exist`);
}

export function createTapService({ taps }: TapServiceDeps) {
  return {
    list(): Tap[] {
      return taps.list();
    },

    rename(id: TapId, name: string): Tap {
      const tap = taps.rename(id, name);
      if (!tap) throw unknownTap(id);
      return tap;
    },
  };
}

export type TapService = ReturnType<typeof createTapService>;
