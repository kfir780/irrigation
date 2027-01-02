import { useEffect, useRef } from 'react';
import type { LiveState } from '../live/live-reducer.ts';
import type { AppUpdater } from './app-updater.ts';

/**
 * Looks for a new version each time the connection is (again) live: an update of the server drops
 * it, and so does returning to the app. Waits while a command has no result yet, or has a failure
 * that the user did not hide.
 */
export function useAppUpdate(
  updater: Pick<AppUpdater, 'watch'>,
  { connection, commands }: LiveState,
): void {
  const commandCount = useRef(0);
  useEffect(() => {
    commandCount.current = commands.size;
  }, [commands]);
  const live = connection === 'live';
  useEffect(
    () => (live ? updater.watch(() => commandCount.current > 0) : undefined),
    [live, updater],
  );
}
