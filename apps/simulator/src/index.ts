// Placeholder entry. Real implementation arrives in build step 3 (DESIGN.md §12).
import { MANUAL_MAX_DURATION_SEC } from '@irrigation/contract';

export function appInfo(): string {
  return `@irrigation/simulator (manual max ${String(MANUAL_MAX_DURATION_SEC)}s)`;
}
