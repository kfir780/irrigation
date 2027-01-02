import { act, render } from '@testing-library/react';
import { createElement, StrictMode } from 'react';
import { vi } from 'vitest';
import { App } from '../App.tsx';
import { CommandSender, type CommandApi } from '../commands/command-sender.ts';
import { LiveConnection } from '../live/live-connection.ts';
import type { QueryApi } from '../queries/query-api.ts';
import { createQueryClient } from '../queries/query-client.ts';
import type { AppUpdater } from '../update/app-updater.ts';
import type { FakeLiveSources } from './fake-live-source.ts';

const unexpected = () => Promise.reject(new Error('Not expected in this test'));

/** The whole app with a fake stream and a fake API. Uses the app's own query settings. */
export function renderApp(
  sources: FakeLiveSources,
  commandApi: CommandApi,
  queryApi: Partial<QueryApi>,
  updater: Pick<AppUpdater, 'watch'> = { watch: () => () => undefined },
): void {
  const app = createElement(App, {
    connection: new LiveConnection(sources.open),
    sender: new CommandSender(commandApi),
    updater,
    queryApi: {
      listTaps: () => Promise.resolve([]),
      listSchedules: () => Promise.resolve([]),
      renameTap: unexpected,
      setScheduleEnabled: unexpected,
      createSchedule: unexpected,
      replaceSchedule: unexpected,
      deleteSchedule: unexpected,
      getHistory: unexpected,
      ...queryApi,
    },
    queryClient: createQueryClient(),
  });
  render(app, { wrapper: StrictMode });
}

/** Lets answers of the fake API reach the screen. Needs fake timers. */
export function settle(ms = 0): Promise<void> {
  return act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}
