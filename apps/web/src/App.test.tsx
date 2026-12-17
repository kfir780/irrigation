import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { App } from './App.tsx';
import { strings } from './text/strings.ts';

it('shows the title on the page and in the browser tab', () => {
  render(<App />);
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(strings.appTitle);
  expect(screen.getByRole('main')).toBeDefined();
  expect(document.title).toBe(strings.appTitle);
});
