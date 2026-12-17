import { useEffect, useReducer } from 'react';
import type { LiveConnection } from './live-connection.ts';
import { INITIAL_LIVE_STATE, liveReducer, type LiveState } from './live-reducer.ts';

/** What the backend reports, for as long as the component is on screen. */
export function useLiveState(connection: LiveConnection): LiveState {
  const [state, dispatch] = useReducer(liveReducer, INITIAL_LIVE_STATE);
  useEffect(() => connection.start(dispatch), [connection]);
  return state;
}
