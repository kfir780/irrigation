import type { SseState } from '@irrigation/contract';

/** All is well and both taps are closed. */
export function systemState(changes: Partial<SseState> = {}): SseState {
  return {
    online: true,
    active: true,
    clockSynced: true,
    taps: [
      { tapId: 1, name: 'דשא', open: false },
      { tapId: 2, name: 'Roses', open: false },
    ],
    ...changes,
  };
}
