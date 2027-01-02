import type { History } from '@irrigation/contract';
import {
  useMutation,
  useQuery,
  useQueryClient,
  type UseMutationResult,
  type UseQueryResult,
} from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import type { LiveState } from '../live/live-reducer.ts';
import { useQueryApi, type QueryApi } from './query-api.ts';

export const HISTORY_KEY = ['history'] as const;

/** Whether everything from `reached` on is loaded. `next` is where the next page starts. */
function covers(next: string | null, reached: string | null | undefined): boolean {
  if (next === null || reached === undefined) return true;
  return reached !== null && next <= reached;
}

/**
 * Loads from today back to the day that was reached before, or only the first page. Not by the
 * number of pages: after a run today, the first page can be a week with only that run, and the
 * older days that were on screen would disappear. `reached` is asked again after every page,
 * since older days can be added meanwhile.
 */
async function loadHistory(
  api: QueryApi,
  reached: () => string | null | undefined,
): Promise<History> {
  const { days, nextBefore } = await api.getHistory();
  const history = { days: [...days], nextBefore };
  while (!covers(history.nextBefore, reached())) {
    const page = await api.getHistory(history.nextBefore ?? undefined);
    history.days.push(...page.days);
    history.nextBefore = page.nextBefore;
  }
  return history;
}

/** Adds an older page, without the days that a reload already brought meanwhile. */
function withOlder(history: History, page: History): History {
  const last = history.days.at(-1)?.date;
  const older = page.days.filter(({ date }) => last === undefined || date < last);
  const isCovered = covers(history.nextBefore, page.nextBefore);
  return {
    days: [...history.days, ...older],
    nextBefore: isCovered ? history.nextBefore : page.nextBefore,
  };
}

/**
 * The days loaded so far. Starts again with the first page each time the screen is opened. Loads
 * the same days again when a tap opens or closes and when SSE reconnects; until the answer
 * arrives, the old ones stay on screen.
 */
export function useHistory({ connection, system }: LiveState): UseQueryResult<History> {
  const api = useQueryApi();
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: HISTORY_KEY,
    queryFn: () =>
      loadHistory(api, () => queryClient.getQueryData<History>(HISTORY_KEY)?.nextBefore),
    gcTime: 0,
  });

  const reported = JSON.stringify([
    connection === 'live',
    system?.taps.map(({ tapId, open }) => [tapId, open]),
  ]);
  const loadedFor = useRef(reported);
  useEffect(() => {
    if (loadedFor.current === reported) return;
    loadedFor.current = reported;
    if (connection !== 'live') return;
    // A first load that is still running may have missed the change, and would be used as it is.
    void queryClient
      .cancelQueries({ queryKey: HISTORY_KEY })
      .then(() => queryClient.invalidateQueries({ queryKey: HISTORY_KEY }));
  }, [connection, reported, queryClient]);
  return query;
}

/** Loads the days before this one and adds them. */
export function useOlderHistory(): UseMutationResult<History, Error, string> {
  const api = useQueryApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (before: string) => api.getHistory(before),
    onSuccess: (page) => {
      queryClient.setQueryData<History>(
        HISTORY_KEY,
        (history) => history && withOlder(history, page),
      );
    },
  });
}
