import type { SseState } from '@irrigation/contract';

/**
 * `connecting`: nothing received yet. `live`: what we show is current.
 * `reconnecting`: the connection was lost, so what we show may be outdated.
 */
export type ConnectionStatus = 'connecting' | 'live' | 'reconnecting';

export interface LiveState {
  readonly connection: ConnectionStatus;
  /** The last state the backend sent. Undefined until the first one. */
  readonly system: SseState | undefined;
}

export type LiveAction =
  { readonly type: 'state'; readonly state: SseState } | { readonly type: 'connection-lost' };

export const INITIAL_LIVE_STATE: LiveState = { connection: 'connecting', system: undefined };

/** Only a state from the backend makes the connection `live`: every stream starts with one. */
export function liveReducer(current: LiveState, action: LiveAction): LiveState {
  switch (action.type) {
    case 'state':
      return { connection: 'live', system: action.state };
    case 'connection-lost':
      return { ...current, connection: 'reconnecting' };
  }
}
