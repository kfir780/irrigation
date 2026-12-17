import { useEffect, useMemo, useReducer } from 'react';
import type { CommandSender } from '../commands/command-sender.ts';
import type { CommandRequest, CommandTarget } from '../commands/command.ts';
import type { LiveConnection } from './live-connection.ts';
import { INITIAL_LIVE_STATE, liveReducer, type LiveState } from './live-reducer.ts';

export interface GardenActions {
  readonly send: (request: CommandRequest) => void;
  readonly hideFailure: (target: CommandTarget) => void;
}

/** What the backend reports and what became of our commands, while the component is on screen. */
export function useGarden(
  connection: LiveConnection,
  sender: CommandSender,
): readonly [LiveState, GardenActions] {
  const [live, dispatch] = useReducer(liveReducer, INITIAL_LIVE_STATE);
  useEffect(() => connection.start(dispatch), [connection]);
  const actions = useMemo<GardenActions>(
    () => ({
      send: (request) => void sender.send(request, dispatch),
      hideFailure: (target) => {
        dispatch({ type: 'failure-hidden', target });
      },
    }),
    [sender],
  );
  return [live, actions];
}
