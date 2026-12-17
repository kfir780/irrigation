import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { renderUi } from '../testing/render-ui.ts';
import { strings } from '../text/strings.ts';
import { WaterSheet } from './WaterSheet.tsx';

function renderSheet(canWater = true) {
  const onStart = vi.fn();
  const onCancel = vi.fn();
  renderUi(
    <WaterSheet open tapName="Roses" canWater={canWater} onStart={onStart} onCancel={onCancel} />,
  );
  return { onStart, onCancel };
}

const start = () => screen.getByRole<HTMLButtonElement>('button', { name: strings.startWatering });
const minutes = () => screen.getByRole<HTMLInputElement>('textbox', { name: strings.minutes });

it('says which tap it is for', () => {
  renderSheet();
  expect(screen.getByRole('dialog', { name: `${strings.howLong} Roses` })).toBeDefined();
});

it('starts with 10 minutes unless something else is chosen', async () => {
  const { onStart } = renderSheet();
  await userEvent.click(start());
  expect(onStart).toHaveBeenCalledExactlyOnceWith(600);
});

it('starts with a preset', async () => {
  const { onStart } = renderSheet();
  await userEvent.click(screen.getByRole('button', { name: '30' }));
  expect(minutes().value).toBe('30');
  await userEvent.click(start());
  expect(onStart).toHaveBeenCalledExactlyOnceWith(1800);
});

it('starts with any whole number of minutes, also with Enter', async () => {
  const { onStart } = renderSheet();
  await userEvent.clear(minutes());
  await userEvent.type(minutes(), '180{Enter}');
  expect(onStart).toHaveBeenCalledExactlyOnceWith(3 * 60 * 60);
});

it.each(['0', '181', '1.5', '-5', 'abc'])('does not start with %s minutes', async (text) => {
  const { onStart } = renderSheet();
  await userEvent.clear(minutes());
  expect(start().disabled).toBe(true); // An empty field.
  await userEvent.type(minutes(), `${text}{Enter}`);
  expect(start().disabled).toBe(true);
  expect(minutes().getAttribute('aria-invalid')).toBe('true');
  expect(onStart).not.toHaveBeenCalled();
});

it('does not start if the tap cannot be opened any more', async () => {
  const { onStart } = renderSheet(false);
  expect(screen.getByRole('status').textContent).toBe(strings.cannotWaterNow);
  expect(start().disabled).toBe(true);
  await userEvent.type(minutes(), '{Enter}');
  expect(onStart).not.toHaveBeenCalled();
});

it('can be cancelled', async () => {
  const { onStart, onCancel } = renderSheet();
  await userEvent.click(screen.getByRole('button', { name: strings.cancel }));
  expect(onCancel).toHaveBeenCalledOnce();
  expect(onStart).not.toHaveBeenCalled();
});
