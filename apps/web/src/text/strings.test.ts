import { expect, it } from 'vitest';
import { strings } from './strings.ts';

it('says how long a tap still waters, also for a single minute', () => {
  expect(strings.wateringUntil('18:42', 12)).toBe('משקה עד 18:42 (נותרו 12 דקות)');
  expect(strings.wateringUntil('18:42', 1)).toBe('משקה עד 18:42 (נותרה דקה אחת)');
});
