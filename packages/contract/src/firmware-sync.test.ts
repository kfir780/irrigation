import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import * as constants from './constants.js';
import { rejectionReasonSchema, resetReasonSchema } from './mqtt.js';

// The firmware (C++) cannot import this package, so it keeps its own copy of what it needs
// (DESIGN.md §3, §4). This checks that the copies agree: a firmware with a lower max duration
// would reject opens the backend accepted, and a misspelled reason would fail the backend's
// schema.

const LOGIC = new URL('../../../firmware/lib/logic/', import.meta.url);
const read = (file: string) => readFileSync(fileURLToPath(new URL(file, LOGIC)), 'utf8');

/** `constexpr <type> NAME = <digits>;` lines: the firmware writes every number as a literal. */
function numericConstants(source: string): Map<string, number> {
  const found = new Map<string, number>();
  for (const match of source.matchAll(/^constexpr \w+ ([A-Z][A-Z0-9_]*) = (\d+);$/gm)) {
    const [, name, value] = match;
    if (name !== undefined && value !== undefined) found.set(name, Number(value));
  }
  return found;
}

/** The names a C++ name function returns (`return "NAME";`), without duplicates. */
function returnedNames(source: string): string[] {
  const names = new Set<string>();
  for (const [, name] of source.matchAll(/return "([A-Z_]+)";/g)) {
    if (name !== undefined) names.add(name);
  }
  return [...names].sort();
}

const contractNumbers: Record<string, unknown> = constants;

it('has the same value for every number in contract_constants.h', () => {
  const firmware = numericConstants(read('contract_constants.h'));
  // An empty match would pass without checking anything.
  expect(firmware.has('COMMAND_MAX_DURATION_SEC')).toBe(true);
  for (const [name, value] of firmware) {
    expect({ name, value }).toEqual({ name, value: contractNumbers[name] });
  }
});

it('has the contract max duration, so the firmware accepts every open the backend sends', () => {
  expect(numericConstants(read('contract_constants.h')).get('COMMAND_MAX_DURATION_SEC')).toBe(
    constants.COMMAND_MAX_DURATION_SEC,
  );
});

it('names the same rejection reasons', () => {
  expect(returnedNames(read('contract_constants.h'))).toEqual(
    [...rejectionReasonSchema.options].sort(),
  );
});

it('names the same reset reasons', () => {
  expect(returnedNames(read('reset_reason.h'))).toEqual([...resetReasonSchema.options].sort());
});
