import { MANUAL_MAX_DURATION_SEC } from '@irrigation/contract';

// Placeholder. Real UI arrives in build step 4 (DESIGN.md §12).
export function appTitle(): string {
  return `Irrigation (manual max ${String(MANUAL_MAX_DURATION_SEC / 3600)} h)`;
}
