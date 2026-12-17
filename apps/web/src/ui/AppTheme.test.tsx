import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { strings } from '../text/strings.ts';
import { renderUi } from '../testing/render-ui.ts';

it('mirrors styles from left to right', () => {
  renderUi(<Box data-testid="box" sx={{ marginLeft: '8px' }} />);
  const style = getComputedStyle(screen.getByTestId('box'));
  expect(style.marginRight).toBe('8px');
  expect(style.marginLeft).not.toBe('8px');
});

it('makes buttons large enough for a thumb', async () => {
  const onClick = vi.fn();
  renderUi(<Button onClick={onClick}>{strings.water}</Button>);
  const button = screen.getByRole('button', { name: strings.water });
  expect(getComputedStyle(button).minHeight).toBe('48px');
  await userEvent.click(button);
  expect(onClick).toHaveBeenCalledOnce();
});
