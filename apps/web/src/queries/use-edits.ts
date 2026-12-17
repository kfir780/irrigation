import type { ScheduleResponse, Tap, TapId } from '@irrigation/contract';
import { useMutation, useQueryClient, type UseMutationResult } from '@tanstack/react-query';
import { useQueryApi } from './query-api.ts';
import { SCHEDULES_KEY, TAPS_KEY } from './use-lists.ts';

/**
 * Saves one item of a list, and puts it into the loaded list as the backend returned it. Loads
 * the list again only if that is not enough.
 */
function useEdit<Item extends { readonly id: number }, Change>(
  queryKey: readonly string[],
  save: (change: Change) => Promise<Item>,
): UseMutationResult<Item, Error, Change> {
  const queryClient = useQueryClient();
  const reload = () => {
    void queryClient.invalidateQueries({ queryKey });
  };
  return useMutation({
    mutationFn: save,
    onSuccess: (saved) => {
      queryClient.setQueryData<Item[]>(queryKey, (items) =>
        items?.map((item) => (item.id === saved.id ? saved : item)),
      );
      // A load that is already running may bring the old value.
      if (queryClient.isFetching({ queryKey }) > 0) reload();
    },
    // The edit may still have arrived, or the item may be gone.
    onError: reload,
  });
}

export function useRenameTap(tapId: TapId): UseMutationResult<Tap, Error, string> {
  const api = useQueryApi();
  return useEdit(TAPS_KEY, (name: string) => api.renameTap(tapId, name));
}

/** Switches one schedule on or off. The list shows the new value only once it is saved. */
export function useEnableSchedule({
  id,
  tapId,
}: ScheduleResponse): UseMutationResult<ScheduleResponse, Error, boolean> {
  const api = useQueryApi();
  return useEdit(SCHEDULES_KEY, (enabled: boolean) => api.setScheduleEnabled(tapId, id, enabled));
}
