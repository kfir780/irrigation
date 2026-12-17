import createCache from '@emotion/cache';
import { CacheProvider } from '@emotion/react';
import CssBaseline from '@mui/material/CssBaseline';
import { ThemeProvider } from '@mui/material/styles';
import rtlPlugin from '@mui/stylis-plugin-rtl';
import type { ReactNode } from 'react';
import { prefixer } from 'stylis';
import { theme } from './theme.ts';

/** Mirrors left and right in every style. The key keeps these apart from unmirrored styles. */
const rtlCache = createCache({ key: 'rtl', stylisPlugins: [prefixer, rtlPlugin] });

/** Hebrew, right-to-left MUI for everything inside it. Also needs `dir="rtl"` on the page. */
export function AppTheme({ children }: { readonly children: ReactNode }) {
  return (
    <CacheProvider value={rtlCache}>
      <ThemeProvider theme={theme}>
        <CssBaseline />
        {children}
      </ThemeProvider>
    </CacheProvider>
  );
}
