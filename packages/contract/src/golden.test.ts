// The golden MQTT examples in golden/mqtt/: the firmware's native tests
// (firmware/test/test_golden) check the same files, so both sides agree on
// what is valid and what the device publishes, byte for byte.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { TOPICS } from './constants.js';
import {
  activeCommandSchema,
  commandRejectionSchema,
  deviceStateSchema,
  deviceStatusSchema,
  rejectionReasonSchema,
  reportCommandSchema,
  tapCommandSchema,
} from './mqtt.js';

const goldenDir = new URL('../golden/mqtt/', import.meta.url);

const commandFileSchema = z.object({
  commands: z.array(
    z.strictObject({
      name: z.string().min(1),
      topic: z.string(),
      payload: z.string(),
      contract: z.enum(['valid', 'invalid']),
      firmware: z.union([
        z.enum(['changed', 'unchanged', 'report', 'ignored']),
        z.templateLiteral(['rejected ', rejectionReasonSchema]),
      ]),
      given: z
        .strictObject({
          active: z.boolean().optional(),
          open: z.array(z.number().int().positive()).optional(),
        })
        .optional(),
    }),
  ),
});

const deviceFileSchema = z.object({
  payloads: z.array(
    z.strictObject({ name: z.string().min(1), topic: z.string(), payload: z.unknown() }),
  ),
});

function readGolden(file: string): unknown {
  return JSON.parse(readFileSync(new URL(file, goldenDir), 'utf8'));
}

const commandSchemas = new Map<string, z.ZodType>([
  [TOPICS.cmdTap.topic, tapCommandSchema],
  [TOPICS.cmdActive.topic, activeCommandSchema],
  [TOPICS.cmdReport.topic, reportCommandSchema],
]);

const deviceSchemas = new Map<string, z.ZodType>([
  [TOPICS.state.topic, deviceStateSchema],
  [TOPICS.status.topic, deviceStatusSchema],
  [TOPICS.eventRejected.topic, commandRejectionSchema],
]);

/** What the backend's MQTT client sees: JSON.parse, then the schema. */
function contractAccepts(topic: string, payload: string): boolean {
  const schema = commandSchemas.get(topic);
  if (schema === undefined) return false;
  let parsed: unknown;
  try {
    parsed = JSON.parse(payload);
  } catch {
    return false;
  }
  return schema.safeParse(parsed).success;
}

describe('golden commands', () => {
  const { commands } = commandFileSchema.parse(readGolden('commands.json'));

  it('have unique names', () => {
    expect(new Set(commands.map((c) => c.name)).size).toBe(commands.length);
  });

  it.each(commands)('$name: the contract finds it $contract', ({ topic, payload, contract }) => {
    expect(contractAccepts(topic, payload)).toBe(contract === 'valid');
  });

  it('only differ from the firmware where the device answers what zod refuses', () => {
    for (const { name, contract, firmware } of commands) {
      if (contract === 'valid') {
        expect(firmware, name).not.toBe('ignored');
      } else {
        expect(['ignored', 'rejected DURATION_TOO_LONG', 'rejected UNKNOWN_TAP'], name).toContain(
          firmware,
        );
      }
    }
  });
});

describe('golden device payloads', () => {
  const { payloads } = deviceFileSchema.parse(readGolden('device.json'));

  it('have unique names and cover every topic the device publishes', () => {
    expect(new Set(payloads.map((p) => p.name)).size).toBe(payloads.length);
    expect(new Set(payloads.map((p) => p.topic))).toEqual(new Set(deviceSchemas.keys()));
  });

  it.each(payloads)('$name: parses with its schema, nothing stripped', ({ topic, payload }) => {
    const schema = deviceSchemas.get(topic);
    expect(schema).toBeDefined();
    expect(schema?.parse(payload)).toStrictEqual(payload);
  });
});
