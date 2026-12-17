import type { CommandId, SseCommandRejected, SseState, TapId } from '@irrigation/contract';
import type { CommandFailure, TapCommand, TapRequest } from '../commands/tap-command.ts';

/**
 * `connecting`: nothing received yet. `live`: what we show is current.
 * `reconnecting`: the connection was lost, so what we show may be outdated.
 */
export type ConnectionStatus = 'connecting' | 'live' | 'reconnecting';

type TapCommands = ReadonlyMap<TapId, TapCommand>;

export interface LiveState {
  readonly connection: ConnectionStatus;
  /** The last state the backend sent. Undefined until the first one. Commands never change it. */
  readonly system: SseState | undefined;
  /** Commands that wait for their result, or that failed. */
  readonly commands: TapCommands;
}

/** An answer to one command: `attempt` says which. */
interface ForCommand {
  readonly tapId: TapId;
  readonly attempt: number;
}

export type LiveAction =
  | { readonly type: 'state'; readonly state: SseState }
  | { readonly type: 'connection-lost' }
  | { readonly type: 'command-rejected'; readonly rejection: SseCommandRejected }
  | (ForCommand & { readonly type: 'command-sent'; readonly action: TapRequest['action'] })
  | (ForCommand & { readonly type: 'command-accepted'; readonly commandId: CommandId })
  | (ForCommand & { readonly type: 'command-failed'; readonly failure: CommandFailure })
  | { readonly type: 'failure-hidden'; readonly tapId: TapId };

export const INITIAL_LIVE_STATE: LiveState = {
  connection: 'connecting',
  system: undefined,
  commands: new Map(),
};

/** Drops every command whose tap now does what was asked. */
function withoutDone(commands: TapCommands, { taps }: SseState): TapCommands {
  const open = new Map(taps.map((tap) => [tap.tapId, tap.open]));
  return new Map(
    [...commands].filter(([tapId, { action }]) => open.get(tapId) !== (action === 'open')),
  );
}

/** Changes the command only if it is still the tap's latest one and still waits. */
function updateWaiting(
  current: LiveState,
  { tapId, attempt }: ForCommand,
  update: (command: TapCommand) => TapCommand,
): LiveState {
  const command = current.commands.get(tapId);
  if (command?.attempt !== attempt || command.failure) return current;
  return { ...current, commands: new Map(current.commands).set(tapId, update(command)) };
}

/** Every browser gets every rejection, so most of them can be for someone else's command. */
function reject(command: TapCommand, { commandId, reason }: SseCommandRejected): TapCommand {
  if (command.failure) return command;
  if (command.commandId === commandId) return { ...command, failure: { kind: 'rejected', reason } };
  if (command.commandId) return command;
  return { ...command, earlyRejections: [...command.earlyRejections, { commandId, reason }] };
}

/**
 * Only a state from the backend makes the connection `live` (every stream starts with one), and
 * only a state changes what a tap shows. Commands are kept next to it.
 */
export function liveReducer(current: LiveState, action: LiveAction): LiveState {
  switch (action.type) {
    case 'state':
      return {
        connection: 'live',
        system: action.state,
        commands: withoutDone(current.commands, action.state),
      };
    case 'connection-lost':
      return { ...current, connection: 'reconnecting' };
    case 'command-sent': {
      const command: TapCommand = {
        action: action.action,
        attempt: action.attempt,
        earlyRejections: [],
      };
      return { ...current, commands: new Map(current.commands).set(action.tapId, command) };
    }
    case 'command-accepted':
      return updateWaiting(current, action, (command) => {
        const early = command.earlyRejections.find((one) => one.commandId === action.commandId);
        const accepted = { ...command, commandId: action.commandId };
        if (!early) return accepted;
        return { ...accepted, failure: { kind: 'rejected', reason: early.reason } };
      });
    case 'command-failed':
      return updateWaiting(current, action, (command) => ({ ...command, failure: action.failure }));
    case 'command-rejected':
      return {
        ...current,
        commands: new Map(
          [...current.commands].map(([tapId, command]) => [
            tapId,
            reject(command, action.rejection),
          ]),
        ),
      };
    case 'failure-hidden': {
      const commands = new Map(current.commands);
      commands.delete(action.tapId);
      return { ...current, commands };
    }
  }
}
