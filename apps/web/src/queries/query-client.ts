import { QueryClient } from '@tanstack/react-query';

/** Changing the screen does not load a list again that is newer than this. */
export const FRESH_MS = 60_000;

/**
 * For taps, schedules and the history only. Commands never go through it: it can hold a mutation back while
 * the phone is offline and send it later, and a tap must not open at another time than asked.
 */
export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        // The backend is on the home network, so it can be reached without internet.
        networkMode: 'always',
        staleTime: FRESH_MS,
        // Returning to the app always loads: meanwhile another phone may have changed something.
        refetchOnWindowFocus: 'always',
      },
      // An edit fails at once instead of waiting for internet. It is not tried again either.
      mutations: { networkMode: 'always' },
    },
  });
}
