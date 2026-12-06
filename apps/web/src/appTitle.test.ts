import { describe, expect, it } from 'vitest';
import { appTitle } from './appTitle.ts';

describe('web', () => {
  it('resolves the contract package from source', () => {
    expect(appTitle()).toBe('Irrigation (manual max 3 h)');
  });
});
