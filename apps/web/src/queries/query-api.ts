import { createContext, useContext } from 'react';
import type { ApiClient } from '../api/api-client.ts';

export type QueryApi = Pick<
  ApiClient,
  | 'listTaps'
  | 'listSchedules'
  | 'renameTap'
  | 'setScheduleEnabled'
  | 'createSchedule'
  | 'replaceSchedule'
  | 'deleteSchedule'
  | 'getHistory'
>;

/** Gives the queries their API, so that tests can pass a fake one. */
export const QueryApiContext = createContext<QueryApi | undefined>(undefined);

export function useQueryApi(): QueryApi {
  const api = useContext(QueryApiContext);
  if (!api) throw new Error('QueryApiContext is missing');
  return api;
}
