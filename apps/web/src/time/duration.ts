import { SECONDS_PER_MINUTE } from '@irrigation/contract';

/** Undefined if the typed minutes are not a whole number. The caller checks the limits. */
export function toSeconds(minutes: string): number | undefined {
  return /^\d+$/.test(minutes) ? Number(minutes) * SECONDS_PER_MINUTE : undefined;
}
