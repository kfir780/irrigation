import type { ScheduleResponse, Tap, TapId } from '@irrigation/contract';
import { useMutation, useQueryClient, type UseMutationResult } from '@tanstack/react-query';
import { useQueryApi } from './query-api.ts';
import { SCHEDULES_KEY, TAPS_KEY } from './use-lists.ts';

/**
 * Saves one item of a list, and puts it into the loaded list as the backend returned it. Then
 * loads the list again even after a failure: the edit may have arrived, or the item may be gone.
 */
function useEdit<Item extends { readonly id: number }, Change>(
  queryKey: readonly string[],
  save: (change: Change) => Promise<Item>,
): UseMutationResult<Item, Error, Change> {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: save,
    onSuccess: (saved) => {
      queryClient.setQueryData<Item[]>(queryKey, (items) =>
        items?.map((item) => (item.id === saved.id ? saved : item)),
      );
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey });
    },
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
