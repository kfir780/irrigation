import type { TapId } from '@irrigation/contract';
import { useEffect, useMemo, useReducer } from 'react';
import type { CommandSender } from '../commands/command-sender.ts';
import type { TapRequest } from '../commands/tap-command.ts';
import type { LiveConnection } from './live-connection.ts';
import { INITIAL_LIVE_STATE, liveReducer, type LiveState } from './live-reducer.ts';

export interface TapActions {
  readonly send: (request: TapRequest) => void;
  readonly hideFailure: (tapId: TapId) => void;
}

/** What the backend reports and what became of our commands, while the component is on screen. */
export function useGarden(
  connection: LiveConnection,
  sender: CommandSender,
): readonly [LiveState, TapActions] {
  const [live, dispatch] = useReducer(liveReducer, INITIAL_LIVE_STATE);
  useEffect(() => connection.start(dispatch), [connection]);
  const actions = useMemo<TapActions>(
    () => ({
      send: (request) => void sender.send(request, dispatch),
      hideFailure: (tapId) => {
        dispatch({ type: 'failure-hidden', tapId });
      },
    }),
    [sender],
  );
  return [live, actions];
}
