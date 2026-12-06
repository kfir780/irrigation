import { describe, expect, it } from 'vitest';
import { contractPackageName } from './index.js';

describe('contract', () => {
  it('exports its package name', () => {
    expect(contractPackageName).toBe('@irrigation/contract');
  });
});
