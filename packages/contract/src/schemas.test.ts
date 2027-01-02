import { describe, expect, it } from 'vitest';
import {
  commandAcceptedSchema,
  openTapBodySchema,
  scheduleParamsSchema,
  systemBodySchema,
  tapListSchema,
  tapPatchSchema,
  tapParamsSchema,
} from './api.js';
import {
  COMMAND_MAX_DURATION_SEC,
  MANUAL_MAX_DURATION_SEC,
  MINUTES_PER_DAY,
  MINUTES_PER_WEEK,
  SCHEDULE_MAX_DURATION_SEC,
  TAP_NAME_MAX_LENGTH,
  TOPICS,
} from './constants.js';
import { ERROR_CODES, errorResponseSchema, scheduleOverlapErrorSchema } from './errors.js';
import {
  activeCommandSchema,
  commandRejectionSchema,
  deviceStateSchema,
  deviceStatusSchema,
  reportCommandSchema,
  tapCommandSchema,
} from './mqtt.js';
import {
  daysSchema,
  scheduleDurationSecSchema,
  scheduleInputSchema,
  schedulePatchSchema,
  scheduleResponseSchema,
  scheduleSchema,
  startTimeSchema,
} from './schedule.js';
import { SSE_EVENTS, sseCommandRejectedSchema, ssePingSchema, sseStateSchema } from './sse.js';

const COMMAND_ID = '0b6f9d2e-3c1a-4f5b-9e8d-7a6b5c4d3e2f';
const NOW = '2026-12-06T16:57:01.000Z';
const BOOT = { bootId: '0a1b2c3d', uptimeSec: 3600, resetReason: 'POWER_ON' };

describe('constants', () => {
  it('has a 10,080-minute week', () => {
    expect(MINUTES_PER_WEEK).toBe(10_080);
  });

  it('caps manual and schedule durations at 3 hours', () => {
    expect(MANUAL_MAX_DURATION_SEC).toBe(10_800);
    expect(SCHEDULE_MAX_DURATION_SEC).toBe(10_800);
  });

  it('keeps the command max at the larger of the two maxima', () => {
    expect(COMMAND_MAX_DURATION_SEC).toBe(
      Math.max(MANUAL_MAX_DURATION_SEC, SCHEDULE_MAX_DURATION_SEC),
    );
  });

  it('keeps schedules shorter than a day (one run per day; ranges wrap at most once)', () => {
    expect(SCHEDULE_MAX_DURATION_SEC).toBeLessThanOrEqual(MINUTES_PER_DAY * 60);
  });
});

describe('TOPICS', () => {
  it('never retains commands tap/report or rejection events', () => {
    expect(TOPICS.cmdTap.retain).toBe(false);
    expect(TOPICS.cmdReport.retain).toBe(false);
    expect(TOPICS.eventRejected.retain).toBe(false);
  });

  it('retains desired mode, state and status', () => {
    expect(TOPICS.cmdActive.retain).toBe(true);
    expect(TOPICS.state.retain).toBe(true);
    expect(TOPICS.status.retain).toBe(true);
  });

  it('uses QoS 1 for every topic', () => {
    for (const spec of Object.values(TOPICS)) {
      expect(spec.qos, spec.topic).toBe(1);
    }
  });

  it('uses the topic names from DESIGN.md §4', () => {
    expect(Object.values(TOPICS).map((spec) => spec.topic)).toEqual([
      'irrigation/cmd/tap',
      'irrigation/cmd/active',
      'irrigation/cmd/report',
      'irrigation/state',
      'irrigation/status',
      'irrigation/event/rejected',
    ]);
  });
});

describe('schedule fields', () => {
  it.each(['00:00', '06:30', '12:00', '19:59', '23:59'])('accepts startTime %j', (value) => {
    expect(startTimeSchema.safeParse(value).success).toBe(true);
  });

  it.each(['24:00', '7:00', '07:0', '12:60', '23:5', ' 06:00', '06:00 ', '06-00', ''])(
    'rejects startTime %j',
    (value) => {
      expect(startTimeSchema.safeParse(value).success).toBe(false);
    },
  );

  it('accepts one or more distinct days', () => {
    expect(daysSchema.safeParse(['MON']).success).toBe(true);
    expect(daysSchema.safeParse(['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT']).success).toBe(
      true,
    );
  });

  it.each([[[]], [['MON', 'MON']], [['mon']], [['MONDAY']], [[1]]])('rejects days %j', (value) => {
    expect(daysSchema.safeParse(value).success).toBe(false);
  });

  it.each([60, 120, 1800, SCHEDULE_MAX_DURATION_SEC])(
    'accepts schedule durationSec %d',
    (value) => {
      expect(scheduleDurationSecSchema.safeParse(value).success).toBe(true);
    },
  );

  it.each([0, 59, 61, 90, 60.5, -60, SCHEDULE_MAX_DURATION_SEC + 60, '600'])(
    'rejects schedule durationSec %j',
    (value) => {
      expect(scheduleDurationSecSchema.safeParse(value).success).toBe(false);
    },
  );
});

describe('schedule bodies and responses', () => {
  const input = { days: ['SAT'], startTime: '23:50', durationSec: 1200, enabled: true };

  it('accepts a schedule input', () => {
    expect(scheduleInputSchema.parse(input)).toEqual(input);
  });

  it.each(['days', 'startTime', 'durationSec', 'enabled'])('requires %s', (field) => {
    const withoutField = Object.fromEntries(Object.entries(input).filter(([key]) => key !== field));
    expect(scheduleInputSchema.safeParse(withoutField).success).toBe(false);
  });

  it('accepts a patch with only enabled', () => {
    expect(schedulePatchSchema.safeParse({ enabled: false }).success).toBe(true);
    expect(schedulePatchSchema.safeParse({}).success).toBe(false);
  });

  it('accepts a stored schedule with UTC timestamps', () => {
    const schedule = { ...input, id: 3, tapId: 2, createdAt: NOW, updatedAt: NOW };
    expect(scheduleSchema.parse(schedule)).toEqual(schedule);
    expect(scheduleSchema.safeParse({ ...schedule, createdAt: '2026-12-06 16:57' }).success).toBe(
      false,
    );
    for (const nextRunAt of [NOW, null]) {
      expect(scheduleResponseSchema.parse({ ...schedule, nextRunAt }).nextRunAt).toBe(nextRunAt);
    }
    expect(scheduleResponseSchema.safeParse(schedule).success).toBe(false);
  });
});

describe('API', () => {
  it('parses path params to positive integers', () => {
    expect(tapParamsSchema.parse({ id: '3' })).toEqual({ id: 3 });
    expect(scheduleParamsSchema.parse({ id: '3', sid: '12' })).toEqual({ id: 3, sid: 12 });
    expect(tapParamsSchema.parse({ id: '1' })).toEqual({ id: 1 });
    expect(tapParamsSchema.parse({ id: '9007199254740991' })).toEqual({
      id: Number.MAX_SAFE_INTEGER,
    });
  });

  it.each([
    ['1e1', 'exponent notation'],
    ['0x10', 'hex'],
    ['0b11', 'binary'],
    ['03', 'leading zero'],
    [' 3', 'leading space'],
    ['3 ', 'trailing space'],
    ['+3', 'plus sign'],
    ['-1', 'negative'],
    ['0', 'zero'],
    ['1.5', 'decimal'],
    ['3.0', 'decimal zero'],
    ['', 'empty'],
    ['abc', 'not a number'],
    ['Infinity', 'Infinity'],
    ['9007199254740992', 'beyond MAX_SAFE_INTEGER'],
  ])('rejects path id %j (%s)', (id) => {
    expect(tapParamsSchema.safeParse({ id }).success).toBe(false);
    expect(scheduleParamsSchema.safeParse({ id: '1', sid: id }).success).toBe(false);
  });

  it('accepts a tap rename and trims the name', () => {
    expect(tapPatchSchema.parse({ name: 'Front lawn' })).toEqual({ name: 'Front lawn' });
    expect(tapPatchSchema.parse({ name: '  Garden  ' })).toEqual({ name: 'Garden' });
    expect(tapPatchSchema.parse({ name: 'x'.repeat(TAP_NAME_MAX_LENGTH) }).name).toHaveLength(
      TAP_NAME_MAX_LENGTH,
    );
    expect(tapPatchSchema.parse({ name: 'גינה קדמית' })).toEqual({ name: 'גינה קדמית' });
  });

  it.each<[unknown, string]>([
    ['', 'empty'],
    ['   ', 'only whitespace'],
    ['x'.repeat(TAP_NAME_MAX_LENGTH + 1), 'too long'],
    [3, 'not a string'],
    [undefined, 'missing'],
  ])('rejects tap name %j (%s)', (name) => {
    expect(tapPatchSchema.safeParse({ name }).success).toBe(false);
  });

  it('accepts a tap list', () => {
    expect(tapListSchema.safeParse([{ id: 1, name: 'Front lawn' }]).success).toBe(true);
    expect(tapListSchema.safeParse([{ id: 1, name: '' }]).success).toBe(false);
  });

  it.each([1, 59, 61, 600, MANUAL_MAX_DURATION_SEC])(
    'accepts manual open of %d seconds (any whole number)',
    (durationSec) => {
      expect(openTapBodySchema.safeParse({ durationSec }).success).toBe(true);
    },
  );

  it.each([0, -1, 1.5, MANUAL_MAX_DURATION_SEC + 1, '600', undefined])(
    'rejects manual open of %j seconds',
    (durationSec) => {
      expect(openTapBodySchema.safeParse({ durationSec }).success).toBe(false);
    },
  );

  it('accepts a system body', () => {
    expect(systemBodySchema.safeParse({ active: false }).success).toBe(true);
    expect(systemBodySchema.safeParse({ active: 'false' }).success).toBe(false);
  });

  it('returns a commandId with 202', () => {
    expect(commandAcceptedSchema.safeParse({ commandId: COMMAND_ID }).success).toBe(true);
    expect(commandAcceptedSchema.safeParse({ commandId: 'abc' }).success).toBe(false);
  });
});

describe('errors', () => {
  it('accepts the common error shape, with or without details', () => {
    expect(
      errorResponseSchema.safeParse({ error: 'DEVICE_OFFLINE', message: 'ESP32 is offline' })
        .success,
    ).toBe(true);
    expect(
      errorResponseSchema.safeParse({
        error: 'VALIDATION_ERROR',
        message: 'Invalid body',
        details: { issues: [] },
      }).success,
    ).toBe(true);
  });

  it('rejects unknown codes and a missing message', () => {
    expect(errorResponseSchema.safeParse({ error: 'NOPE', message: 'x' }).success).toBe(false);
    expect(errorResponseSchema.safeParse({ error: 'DEVICE_OFFLINE' }).success).toBe(false);
  });

  it('exposes error codes as constants', () => {
    expect(ERROR_CODES.DEVICE_OFFLINE).toBe('DEVICE_OFFLINE');
    expect(ERROR_CODES.NOT_FOUND).toBe('NOT_FOUND');
    expect(ERROR_CODES.SCHEDULE_OVERLAP).toBe('SCHEDULE_OVERLAP');
  });

  it('puts the overlap conflict in details.conflictsWith', () => {
    const body = {
      error: 'SCHEDULE_OVERLAP',
      message: 'Overlaps schedule 3',
      details: {
        conflictsWith: { id: 3, days: ['SAT'], startTime: '23:50', durationSec: 1200 },
      },
    };
    expect(scheduleOverlapErrorSchema.parse(body)).toEqual(body);
    expect(scheduleOverlapErrorSchema.safeParse({ ...body, details: {} }).success).toBe(false);
    expect(scheduleOverlapErrorSchema.safeParse({ ...body, error: 'DEVICE_OFFLINE' }).success).toBe(
      false,
    );
  });
});

describe('MQTT payloads', () => {
  it('accepts open, close and active commands', () => {
    expect(
      tapCommandSchema.safeParse({
        commandId: COMMAND_ID,
        action: 'open',
        tapId: 1,
        durationSec: 600,
      }).success,
    ).toBe(true);
    expect(
      tapCommandSchema.safeParse({ commandId: COMMAND_ID, action: 'close', tapId: 1 }).success,
    ).toBe(true);
    expect(activeCommandSchema.safeParse({ commandId: COMMAND_ID, active: true }).success).toBe(
      true,
    );
  });

  it('accepts a report command, which needs a commandId', () => {
    expect(reportCommandSchema.safeParse({ commandId: COMMAND_ID }).success).toBe(true);
    expect(reportCommandSchema.safeParse({}).success).toBe(false);
  });

  it('requires a duration on every open, up to the command max', () => {
    const base = { commandId: COMMAND_ID, action: 'open', tapId: 1 };
    expect(tapCommandSchema.safeParse(base).success).toBe(false);
    expect(tapCommandSchema.safeParse({ ...base, durationSec: 0 }).success).toBe(false);
    expect(
      tapCommandSchema.safeParse({ ...base, durationSec: COMMAND_MAX_DURATION_SEC }).success,
    ).toBe(true);
    expect(
      tapCommandSchema.safeParse({ ...base, durationSec: COMMAND_MAX_DURATION_SEC + 1 }).success,
    ).toBe(false);
  });

  it('requires the action open or close', () => {
    const base = { commandId: COMMAND_ID, tapId: 1, durationSec: 600 };
    expect(tapCommandSchema.safeParse(base).success).toBe(false);
    expect(tapCommandSchema.safeParse({ ...base, action: 'toggle' }).success).toBe(false);
  });

  it('requires a UUID commandId and a positive tapId', () => {
    const close = { commandId: COMMAND_ID, action: 'close', tapId: 1 };
    expect(tapCommandSchema.safeParse({ ...close, commandId: 'cmd-1' }).success).toBe(false);
    expect(tapCommandSchema.safeParse({ ...close, tapId: 0 }).success).toBe(false);
  });

  it('accepts full device state, with remainingSec on open taps', () => {
    const state = {
      ...BOOT,
      active: true,
      taps: [
        { tapId: 1, open: true, remainingSec: 540 },
        { tapId: 2, open: false },
      ],
    };
    expect(deviceStateSchema.parse(state)).toEqual(state);
  });

  it('rejects device state that lists a tap twice', () => {
    const state = {
      ...BOOT,
      active: true,
      taps: [
        { tapId: 1, open: false },
        { tapId: 1, open: true, remainingSec: 10 },
      ],
    };
    expect(deviceStateSchema.safeParse(state).success).toBe(false);
  });

  it.each(['POWER_ON', 'WATCHDOG', 'BROWNOUT', 'SOFTWARE', 'OTHER'])(
    'accepts reset reason %s',
    (resetReason) => {
      const state = { ...BOOT, resetReason, active: true, taps: [] };
      expect(deviceStateSchema.safeParse(state).success).toBe(true);
    },
  );

  it.each([
    { bootId: undefined },
    { bootId: '' },
    { bootId: '0A1B2C3D' },
    { bootId: '0a1b2c3' },
    { uptimeSec: undefined },
    { uptimeSec: -1 },
    { uptimeSec: 1.5 },
    { resetReason: undefined },
    { resetReason: 'PANIC' },
  ])('requires a valid boot in every state: %j', (change) => {
    const state = { ...BOOT, active: true, taps: [], ...change };
    expect(deviceStateSchema.safeParse(state).success).toBe(false);
  });

  it('accepts status as a JSON object and strips unknown fields', () => {
    expect(deviceStatusSchema.parse({ online: false })).toEqual({ online: false });
    expect(deviceStatusSchema.parse({ online: true, firmwareVersion: '1.0.0' })).toEqual({
      online: true,
    });
    expect(deviceStatusSchema.safeParse('online').success).toBe(false);
  });

  it.each(['SYSTEM_INACTIVE', 'DURATION_TOO_LONG', 'UNKNOWN_TAP'])(
    'accepts rejection reason %s',
    (reason) => {
      expect(commandRejectionSchema.safeParse({ commandId: COMMAND_ID, reason }).success).toBe(
        true,
      );
    },
  );

  it('rejects an unknown rejection reason', () => {
    expect(
      commandRejectionSchema.safeParse({ commandId: COMMAND_ID, reason: 'BUSY' }).success,
    ).toBe(false);
  });
});

describe('SSE payloads', () => {
  it('names the events', () => {
    expect(SSE_EVENTS).toEqual({
      state: 'state',
      commandRejected: 'command-rejected',
      historyChanged: 'history-changed',
      ping: 'ping',
    });
  });

  it('accepts a ping, also if it carries more fields later', () => {
    expect(ssePingSchema.safeParse({}).success).toBe(true);
    expect(ssePingSchema.safeParse({ extra: 1 }).success).toBe(true);
    expect(ssePingSchema.safeParse(null).success).toBe(false);
  });

  it('accepts a state snapshot', () => {
    const state = {
      online: true,
      active: true,
      clockSynced: true,
      taps: [
        { tapId: 1, name: 'Front lawn', open: true, source: 'schedule', endsAt: NOW },
        { tapId: 2, name: 'Garden', open: false },
      ],
    };
    expect(sseStateSchema.parse(state)).toEqual(state);
    expect(
      sseStateSchema.safeParse({
        ...state,
        taps: [{ tapId: 1, name: 'x', open: true, source: 'timer' }],
      }).success,
    ).toBe(false);
  });

  it('accepts command-rejected with or without tapId', () => {
    expect(
      sseCommandRejectedSchema.safeParse({ commandId: COMMAND_ID, reason: 'SYSTEM_INACTIVE' })
        .success,
    ).toBe(true);
    expect(
      sseCommandRejectedSchema.safeParse({ commandId: COMMAND_ID, tapId: 4, reason: 'UNKNOWN_TAP' })
        .success,
    ).toBe(true);
  });
});
