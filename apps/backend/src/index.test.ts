import { describe, expect, it } from 'vitest';
import { appInfo } from './index.js';

describe('backend', () => {
  it('resolves the contract package from source', () => {
    expect(appInfo()).toBe('@irrigation/backend (manual max 10800s)');
  });
});
