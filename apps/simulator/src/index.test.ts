import { describe, expect, it } from 'vitest';
import { appInfo } from './index.js';

describe('simulator', () => {
  it('resolves the contract package from source', () => {
    expect(appInfo()).toBe('@irrigation/simulator using @irrigation/contract');
  });
});
