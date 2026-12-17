import { heIL } from '@mui/material/locale';
import { createTheme } from '@mui/material/styles';

/** Smallest height of anything the user taps: large enough for a thumb. */
const TOUCH_TARGET_PX = 48;

export const theme = createTheme(
  {
    direction: 'rtl',
    palette: {
      primary: { main: '#00695c' },
    },
    typography: {
      // The device's own font: MUI's default, Roboto, has no Hebrew letters.
      fontFamily: 'system-ui, -apple-system, "Segoe UI", Arial, sans-serif',
    },
    components: {
      MuiButton: {
        styleOverrides: { root: { minHeight: TOUCH_TARGET_PX } },
      },
      MuiIconButton: {
        styleOverrides: { root: { minWidth: TOUCH_TARGET_PX, minHeight: TOUCH_TARGET_PX } },
      },
    },
  },
  heIL,
);
