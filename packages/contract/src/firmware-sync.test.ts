import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import * as constants from './constants.js';
import { rejectionReasonSchema, resetReasonSchema } from './mqtt.js';

// The firmware (C++) cannot import this package, so it keeps its own copy of what it needs
// (DESIGN.md §3, §4). This checks that the copies agree: a firmware with a lower max duration
// would reject opens the backend accepted, a misspelled reason would fail the backend's schema,
// and a tap the backend has but the firmware does not would be rejected as UNKNOWN_TAP.

const LOGIC = new URL('../../../firmware/lib/logic/', import.meta.url);
const read = (file: string) => readFileSync(fileURLToPath(new URL(file, LOGIC)), 'utf8');
const MIGRATIONS = fileURLToPath(new URL('../../../apps/backend/drizzle/', import.meta.url));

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

/**
 * The tap ids the backend's migrations insert, in order. Fails on a migration that deletes taps
 * or changes their ids, which this simple reading would miss.
 */
function seededTapIds(): number[] {
  const ids: number[] = [];
  const files = readdirSync(MIGRATIONS)
    .filter((file) => file.endsWith('.sql'))
    .sort();
  for (const file of files) {
    const sql = readFileSync(`${MIGRATIONS}/${file}`, 'utf8');
    if (/(DELETE FROM|UPDATE) `taps`/.test(sql)) {
      throw new Error(`${file} deletes or updates taps: extend firmware-sync.test.ts`);
    }
    for (const [, values] of sql.matchAll(/INSERT INTO `taps` \([^)]*\) VALUES (.*);/g)) {
      for (const [, id] of (values ?? '').matchAll(/\((\d+),/g)) {
        ids.push(Number(id));
      }
    }
  }
  return ids;
}

/** `constexpr TopicSpec TOPIC_X = {"topic", qos, retain};` lines, by name. */
function topicSpecs(source: string): Map<string, { topic: string; qos: number; retain: boolean }> {
  const found = new Map<string, { topic: string; qos: number; retain: boolean }>();
  const pattern = /^constexpr TopicSpec (TOPIC_[A-Z_]+) = \{"([^"]+)", (\d), (true|false)\};$/gm;
  for (const [, name, topic, qos, retain] of source.matchAll(pattern)) {
    if (name !== undefined && topic !== undefined) {
      found.set(name, { topic, qos: Number(qos), retain: retain === 'true' });
    }
  }
  return found;
}

/** cmdTap -> TOPIC_CMD_TAP */
const firmwareTopicName = (key: string) =>
  `TOPIC_${key.replace(/[A-Z]/g, (c) => `_${c}`).toUpperCase()}`;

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

// The firmware accepts tap ids 1 to ZONE_TAP_COUNT (tap_controller.h; its native tests check that
// 0 and ZONE_TAP_COUNT + 1 are UNKNOWN_TAP).
it('knows exactly the taps the backend seeds', () => {
  const zoneTapCount = numericConstants(read('tap_controller.h')).get('ZONE_TAP_COUNT');
  expect(zoneTapCount).toBeDefined();
  const firmwareTapIds = Array.from({ length: zoneTapCount ?? 0 }, (_, i) => i + 1);
  expect(seededTapIds()).toEqual(firmwareTapIds);
});

it('has every topic with the same QoS and retain flag, and no other', () => {
  const firmware = topicSpecs(read('contract_constants.h'));
  const contract = new Map(
    Object.entries(constants.TOPICS).map(([key, spec]) => [firmwareTopicName(key), { ...spec }]),
  );
  expect(firmware).toEqual(contract);
});
