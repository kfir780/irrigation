// Placeholder entry. Real implementation arrives in build step 3 (DESIGN.md §12).
import { contractPackageName } from '@irrigation/contract';

export function appInfo(): string {
  return `@irrigation/simulator using ${contractPackageName}`;
}
