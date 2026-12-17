import type { ScheduleId, ScheduleInput, ScheduleResponse, Tap, TapId } from '@irrigation/contract';
import { useMutation, useQueryClient, type UseMutationResult } from '@tanstack/react-query';
import { useQueryApi } from './query-api.ts';
import { SCHEDULES_KEY, TAPS_KEY } from './use-lists.ts';

/** The list with an item as the backend returned it: changed in place, or added if it is new. */
function withSaved<Item extends { readonly id: number }>(items: Item[], saved: Item): Item[] {
  return items.some(({ id }) => id === saved.id)
    ? items.map((item) => (item.id === saved.id ? saved : item))
    : [...items, saved];
}

/**
 * Sends an edit of a list, and then applies the answer to the loaded list. Loads the list again
 * only if that is not enough.
 */
function useEdit<Item, Change, Answer>(
  queryKey: readonly string[],
  send: (change: Change) => Promise<Answer>,
  apply: (items: Item[], answer: Answer) => Item[],
): UseMutationResult<Answer, Error, Change> {
  const queryClient = useQueryClient();
  const reload = () => {
    void queryClient.invalidateQueries({ queryKey });
  };
  return useMutation({
    mutationFn: send,
    onSuccess: (answer) => {
      queryClient.setQueryData<Item[]>(queryKey, (items) => items && apply(items, answer));
      // A load that is already running may bring the old value.
      if (queryClient.isFetching({ queryKey }) > 0) reload();
    },
    // The edit may still have arrived, or the item may be gone.
    onError: reload,
  });
}

export function useRenameTap(tapId: TapId): UseMutationResult<Tap, Error, string> {
  const api = useQueryApi();
  return useEdit(TAPS_KEY, (name: string) => api.renameTap(tapId, name), withSaved<Tap>);
}

/** Switches one schedule on or off. The list shows the new value only once it is saved. */
export function useEnableSchedule({
  id,
  tapId,
}: ScheduleResponse): UseMutationResult<ScheduleResponse, Error, boolean> {
  const api = useQueryApi();
  return useEdit(
    SCHEDULES_KEY,
    (enabled: boolean) => api.setScheduleEnabled(tapId, id, enabled),
    withSaved<ScheduleResponse>,
  );
}

/** Creates a schedule, or replaces the one with this id. */
export function useSaveSchedule(
  tapId: TapId,
  id: ScheduleId | undefined,
): UseMutationResult<ScheduleResponse, Error, ScheduleInput> {
  const api = useQueryApi();
  return useEdit(
    SCHEDULES_KEY,
    (input: ScheduleInput) =>
      id === undefined ? api.createSchedule(tapId, input) : api.replaceSchedule(tapId, id, input),
    withSaved<ScheduleResponse>,
  );
}

export function useDeleteSchedule({
  id,
  tapId,
}: ScheduleResponse): UseMutationResult<void, Error, void> {
  const api = useQueryApi();
  return useEdit(
    SCHEDULES_KEY,
    () => api.deleteSchedule(tapId, id),
    (schedules: ScheduleResponse[]) => schedules.filter((one) => one.id !== id),
  );
}
