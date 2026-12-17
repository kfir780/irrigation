import { render, type RenderResult } from '@testing-library/react';
import type { ReactElement } from 'react';
import { AppTheme } from '../ui/AppTheme.tsx';

/** Renders a component as it looks inside the app: Hebrew, right-to-left, with the app's theme. */
export function renderUi(ui: ReactElement): RenderResult {
  return render(ui, { wrapper: AppTheme });
}
