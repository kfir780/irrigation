import { QueryClient } from '@tanstack/react-query';

/**
 * For taps and schedules only. Commands never go through it: it can hold a mutation back while
 * the phone is offline and send it later, and a tap must not open at another time than asked.
 */
export function createQueryClient(): QueryClient {
  return new QueryClient({
    // The backend is on the home network, so it can be reached without internet.
    defaultOptions: { queries: { networkMode: 'always' } },
  });
}
