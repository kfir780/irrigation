import { ERROR_CODES, type Tap, type TapId } from '@irrigation/contract';
import { AppError } from '../errors.js';
import type { TapRepository } from '../repositories/taps.js';
import type { LiveUpdates } from './live.js';

export function unknownTap(id: TapId): AppError {
  return new AppError(404, ERROR_CODES.UNKNOWN_TAP, `Tap ${String(id)} does not exist`);
}

export class TapService {
  constructor(
    private readonly taps: TapRepository,
    private readonly live: LiveUpdates,
  ) {}

  list(): Tap[] {
    return this.taps.list();
  }

  rename(id: TapId, name: string): Tap {
    const tap = this.taps.rename(id, name);
    if (!tap) throw unknownTap(id);
    this.live.stateChanged(); // The state includes the names.
    return tap;
  }
}
