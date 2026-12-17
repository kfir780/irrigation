// stylis has no types of its own. Only what AppTheme.tsx uses.
declare module 'stylis' {
  import type { StylisPlugin } from '@emotion/cache';
  export const prefixer: StylisPlugin;
}
