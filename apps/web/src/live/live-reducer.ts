import type { CommandId, SseCommandRejected, SseState } from '@irrigation/contract';
import type { Command, CommandAction, CommandFailure, CommandTarget } from '../commands/command.ts';

/**
 * `connecting`: nothing received yet. `live`: what we show is current.
 * `reconnecting`: the connection was lost, so what we show may be outdated.
 */
export type ConnectionStatus = 'connecting' | 'live' | 'reconnecting';

type Commands = ReadonlyMap<CommandTarget, Command>;

export interface LiveState {
  readonly connection: ConnectionStatus;
  /** The last state the backend sent. Undefined until the first one. Commands never change it. */
  readonly system: SseState | undefined;
  /** Grows by one each time the backend says that the history changed. */
  readonly historyChanges: number;
  /** Commands that wait for their result, or that failed. */
  readonly commands: Commands;
}

/** An answer to one command: `attempt` says which. */
interface ForCommand {
  readonly target: CommandTarget;
  readonly attempt: number;
}

export type LiveAction =
  | { readonly type: 'state'; readonly state: SseState }
  | { readonly type: 'connection-lost' }
  | { readonly type: 'history-changed' }
  | { readonly type: 'command-rejected'; readonly rejection: SseCommandRejected }
  | (ForCommand & { readonly type: 'command-sent'; readonly action: CommandAction })
  | (ForCommand & { readonly type: 'command-accepted'; readonly commandId: CommandId })
  | (ForCommand & { readonly type: 'command-failed'; readonly failure: CommandFailure })
  | { readonly type: 'failure-hidden'; readonly target: CommandTarget };

export const INITIAL_LIVE_STATE: LiveState = {
  connection: 'connecting',
  system: undefined,
  historyChanges: 0,
  commands: new Map(),
};

/** True if the state shows what was asked. */
function isDone(target: CommandTarget, action: CommandAction, { active, taps }: SseState): boolean {
  const open = taps.find((tap) => tap.tapId === target)?.open;
  switch (action) {
    case 'open':
      return open === true;
    case 'close':
      return open === false;
    case 'activate':
      return active;
    case 'deactivate':
      return !active;
  }
}

/** We got no answer in time, which does not mean that it did not work. */
function isUnsure({ kind }: CommandFailure): boolean {
  return kind === 'no-answer' || kind === 'not-confirmed';
}

/** Without a connection we cannot know, so wait with saying that a command may have failed. */
function holdUnsure(commands: Commands): Commands {
  return new Map(
    [...commands].map(([target, command]) => {
      const { failure, ...waiting } = command;
      if (!failure || !isUnsure(failure)) return [target, command];
      return [target, { ...waiting, unsureFailure: failure }];
    }),
  );
}

/** Removes the commands that worked. For the others, what we were not sure of is now a failure. */
function settle(commands: Commands, state: SseState): Commands {
  return new Map(
    [...commands]
      .filter(([target, { action }]) => !isDone(target, action, state))
      .map(([target, { unsureFailure, ...command }]) => {
        const failure = command.failure ?? unsureFailure;
        return [target, { ...command, ...(failure && { failure }) }];
      }),
  );
}

/** Changes the command only if it is still the latest one for its target and still waits. */
function updateWaiting(
  current: LiveState,
  { target, attempt }: ForCommand,
  update: (command: Command) => Command,
): LiveState {
  const command = current.commands.get(target);
  if (command?.attempt !== attempt || command.failure) return current;
  return { ...current, commands: new Map(current.commands).set(target, update(command)) };
}

/** Every browser gets every rejection, so most of them can be for someone else's command. */
function reject(command: Command, { commandId, reason }: SseCommandRejected): Command {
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
        ...current,
        connection: 'live',
        system: action.state,
        commands: settle(current.commands, action.state),
      };
    case 'connection-lost':
      return {
        ...current,
        connection: 'reconnecting',
        commands: holdUnsure(current.commands),
      };
    case 'history-changed':
      return { ...current, historyChanges: current.historyChanges + 1 };
    case 'command-sent': {
      const command: Command = {
        action: action.action,
        attempt: action.attempt,
        earlyRejections: [],
      };
      return { ...current, commands: new Map(current.commands).set(action.target, command) };
    }
    case 'command-accepted':
      return updateWaiting(current, action, (command) => {
        const early = command.earlyRejections.find((one) => one.commandId === action.commandId);
        const accepted = { ...command, commandId: action.commandId };
        if (!early) return accepted;
        return { ...accepted, failure: { kind: 'rejected', reason: early.reason } };
      });
    case 'command-failed':
      return updateWaiting(current, action, (command) =>
        current.connection !== 'live' && isUnsure(action.failure)
          ? { ...command, unsureFailure: action.failure }
          : { ...command, failure: action.failure },
      );
    case 'command-rejected':
      return {
        ...current,
        commands: new Map(
          [...current.commands].map(([target, command]) => [
            target,
            reject(command, action.rejection),
          ]),
        ),
      };
    case 'failure-hidden': {
      const commands = new Map(current.commands);
      commands.delete(action.target);
      return { ...current, commands };
    }
  }
}
