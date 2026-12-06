import { describe, expect, it } from 'vitest';
import { systemClock } from './clock.js';

describe('systemClock', () => {
  it('returns a new Date on each call', () => {
    const first = systemClock.now();
    expect(first).toBeInstanceOf(Date);
    expect(systemClock.now()).not.toBe(first);
  });
});
