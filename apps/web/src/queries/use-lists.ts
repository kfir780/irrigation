import type { ScheduleResponse, Tap } from '@irrigation/contract';
import { useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { useEffect } from 'react';
import type { LiveState } from '../live/live-reducer.ts';
import { useQueryApi } from './query-api.ts';

export const TAPS_KEY = ['taps'] as const;
export const SCHEDULES_KEY = ['schedules'] as const;

/** How soon to ask again if a start has passed but the backend still reports it (clocks differ). */
export const PASSED_REFETCH_MS = 10_000;

/** When to load again: when the next run starts, since its `nextRunAt` is then in the past. */
function untilNextRun(schedules: readonly ScheduleResponse[] | undefined): number | false {
  const starts = (schedules ?? []).flatMap(({ nextRunAt }) =>
    nextRunAt === null ? [] : [new Date(nextRunAt).getTime()],
  );
  if (starts.length === 0) return false;
  const wait = Math.min(...starts) - Date.now();
  return wait > 0 ? wait : PASSED_REFETCH_MS;
}

export function useTaps(): UseQueryResult<Tap[]> {
  const api = useQueryApi();
  return useQuery({ queryKey: TAPS_KEY, queryFn: () => api.listTaps() });
}

/** The schedules of all taps. */
export function useSchedules(): UseQueryResult<ScheduleResponse[]> {
  const api = useQueryApi();
  return useQuery({
    queryKey: SCHEDULES_KEY,
    queryFn: () => api.listSchedules(),
    refetchInterval: ({ state }) => untilNextRun(state.data),
  });
}

/**
 * Loads the lists again when SSE reconnects, and when it reports something that changes them: a
 * run that starts or ends, a new name, or a clock that got synced.
 */
export function useRefreshLists({ connection, system }: LiveState): void {
  const queryClient = useQueryClient();
  const live = connection === 'live';
  const reported = JSON.stringify([
    system?.clockSynced,
    system?.taps.map(({ tapId, name, open }) => [tapId, name, open]),
  ]);
  useEffect(() => {
    if (live) void queryClient.invalidateQueries();
  }, [live, reported, queryClient]);
}
