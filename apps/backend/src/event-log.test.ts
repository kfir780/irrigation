import { commandAcceptedSchema, TOPICS, type ResetReason } from '@irrigation/contract';
import { asc } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { events } from './db/schema.js';
import { ANSWER_TIMEOUT_MS } from './device/sent-commands.js';
import { EventRepository } from './repositories/events.js';
import { buildTestApi } from './testing/test-api.js';

const NOW = new Date('2026-12-10T04:00:00.000Z');

let now: Date;
let device: { bootId: string; bootedAt: Date; resetReason: ResetReason };
let api: ReturnType<typeof buildTestApi>;
beforeEach(() => {
  now = NOW;
  device = { bootId: '00000001', bootedAt: secondsAgo(3600), resetReason: 'POWER_ON' };
  api = buildTestApi({ now: () => now });
  api.system.setActive(true);
  api.transport.receive(TOPICS.status, { online: true });
  report({});
});
afterEach(async () => {
  await api.app.close();
});

const secondsAgo = (sec: number) => new Date(now.getTime() - sec * 1000);

function wait(ms: number): void {
  now = new Date(now.getTime() + ms);
}

/** The device reports these taps open, with their seconds left, and the others closed. */
function report(
  left: Record<number, number>,
  { active = true, retained = false, tapIds = [1, 2] } = {},
): void {
  const taps = tapIds.map((tapId) => {
    const remainingSec = left[tapId];
    return remainingSec === undefined
      ? { tapId, open: false }
      : { tapId, open: true, remainingSec };
  });
  const { bootId, bootedAt, resetReason } = device;
  const uptimeSec = Math.floor((now.getTime() - bootedAt.getTime()) / 1000);
  const state = { bootId, uptimeSec, resetReason, active, taps };
  api.transport.receive(TOPICS.state, state, retained);
}

/** The device restarts. It does not report until the test calls report(). */
function reboot(resetReason: ResetReason, secAgo = 3): void {
  device = { bootId: '00000002', bootedAt: secondsAgo(secAgo), resetReason };
}

async function setActive(active: boolean): Promise<void> {
  const { statusCode } = await api.app.inject({
    method: 'PUT',
    url: '/system',
    payload: { active },
  });
  expect(statusCode).toBe(202);
}

/** Sends a command through the API and returns its commandId. */
async function send(action: 'open' | 'close', tapId = 1, durationSec = 600): Promise<string> {
  const response = await api.app.inject({
    method: 'POST',
    url: `/taps/${String(tapId)}/${action}`,
    ...(action === 'open' ? { payload: { durationSec } } : {}),
  });
  expect(response.statusCode).toBe(202);
  return commandAcceptedSchema.parse(response.json()).commandId;
}

const history = () => api.db.select().from(events).orderBy(asc(events.id)).all();
/** The history as short lines, e.g. "1 opened manual". */
const lines = () =>
  history().map(({ tapId, type, source }) => `${String(tapId)} ${type} ${source}`);

describe('opened', () => {
  it('is logged when the device reports it, not when it is sent', async () => {
    await send('open');
    expect(lines()).toEqual([]);
    wait(200);
    report({ 1: 600 });
    expect(history()).toMatchObject([
      { tapId: 1, type: 'opened', source: 'manual', at: now.toISOString() },
    ]);
  });

  it('is logged once: not again for later reports or when extended', async () => {
    await send('open');
    report({ 1: 600 });
    report({ 1: 570 });
    await send('open', 1, 900);
    report({ 1: 900 });
    expect(lines()).toEqual(['1 opened manual']);
  });
});

describe('closed', () => {
  beforeEach(async () => {
    await send('open');
    report({ 1: 600 });
  });

  it('by a close command is manual', async () => {
    await send('close');
    report({});
    report({});
    expect(lines()).toEqual(['1 opened manual', '1 closed manual']);
  });

  it('is still manual after a report that was sent before the close', async () => {
    await send('close');
    report({ 1: 599 });
    report({});
    expect(lines().at(-1)).toBe('1 closed manual');
  });

  it('by turning the system off is system, for every open tap', async () => {
    await send('open', 2);
    report({ 1: 600, 2: 600 });
    await setActive(false);
    report({}, { active: false });
    expect(lines().slice(2)).toEqual(['1 closed system', '2 closed system']);
  });

  it('is still system if the system is already on again', async () => {
    await setActive(false);
    await setActive(true);
    report({}, { active: false });
    report({});
    expect(lines().at(-1)).toBe('1 closed system');
  });

  it.each([600_000, 590_000])('by itself is timeout, also after %d ms of 600 s', (ms) => {
    wait(ms);
    report({});
    expect(lines().at(-1)).toBe('1 closed timeout');
    expect(history().at(-1)?.reason).toBeNull();
  });

  it('during a loss of the broker is logged at the next fresh report', () => {
    api.transport.handlers?.disconnected();
    wait(700_000);
    report({}, { retained: true });
    expect(lines()).toEqual(['1 opened manual']);
    report({});
    expect(lines().at(-1)).toBe('1 closed timeout');
  });

  it('does not blame a close command that was lost long ago', async () => {
    await send('close');
    wait(ANSWER_TIMEOUT_MS + 1);
    report({ 1: 569 });
    wait(569_000);
    report({});
    expect(lines().at(-1)).toBe('1 closed timeout');
  });
});

describe('closed by a restart of the device', () => {
  beforeEach(async () => {
    await send('open');
    report({ 1: 600 });
    wait(60_000);
  });
  const last = () => history().at(-1);

  it('saves the bootId on the open', () => {
    expect(last()).toMatchObject({ type: 'opened', bootId: '00000001' });
  });

  it.each(['POWER_ON', 'WATCHDOG', 'BROWNOUT', 'SOFTWARE', 'OTHER'] as const)(
    'is boot, with reason %s',
    (resetReason) => {
      reboot(resetReason);
      report({});
      expect(last()).toMatchObject({
        tapId: 1,
        type: 'closed',
        source: 'boot',
        reason: resetReason,
      });
    },
  );

  // MQTT does not guarantee the order of messages on different topics.
  const status = (online: boolean) => () => {
    api.transport.receive(TOPICS.status, { online });
  };
  const state = () => {
    report({});
  };
  it.each([
    ['offline, online, state', [status(false), status(true), state]],
    ['offline, state, online', [status(false), state, status(true)]],
    ['state, offline, online', [state, status(false), status(true)]],
    ['state only', [state]],
  ])('is boot for the messages: %s', (_name, messages) => {
    reboot('WATCHDOG');
    for (const receive of messages) receive();
    expect(lines()).toEqual(['1 opened manual', '1 closed boot']);
  });

  it('is logged for every open tap', async () => {
    await send('open', 2);
    report({ 1: 540, 2: 600 });
    wait(10_000);
    reboot('POWER_ON');
    report({});
    expect(lines().slice(2)).toEqual(['1 closed boot', '2 closed boot']);
  });

  it('is boot also if it took the device minutes to connect again', () => {
    wait(300_000);
    reboot('POWER_ON', 299);
    report({});
    expect(last()?.source).toBe('boot');
  });

  it('is boot when the device lost its saved mode and reports inactive', () => {
    reboot('POWER_ON');
    report({}, { active: false });
    expect(last()?.source).toBe('boot');
  });

  it('is boot when a close command was on its way', async () => {
    await send('close');
    wait(10_000);
    reboot('WATCHDOG');
    report({});
    expect(last()?.source).toBe('boot');
  });

  it('is timeout if the tap had already reached its end before the restart', () => {
    wait(3_600_000);
    reboot('POWER_ON');
    report({});
    expect(last()).toMatchObject({ source: 'timeout', reason: null });
  });

  it('is not boot when the device only lost its connection', () => {
    status(false)();
    wait(540_000);
    status(true)();
    report({});
    expect(last()).toMatchObject({ source: 'timeout', reason: null });
  });

  it('does not count for a run that started after it', async () => {
    reboot('WATCHDOG');
    report({});
    await send('open', 2, 10);
    report({ 2: 10 });
    wait(10_000);
    report({});
    expect(last()).toMatchObject({ tapId: 2, source: 'timeout', reason: null });
  });
});

describe('quick commands in a row', () => {
  it('open, then close before the first report', async () => {
    await send('open');
    await send('close');
    report({ 1: 600 });
    report({});
    expect(lines()).toEqual(['1 opened manual', '1 closed manual']);
  });

  it('close of a closed tap does not count for a later run', async () => {
    await send('close');
    await send('open', 1, 10);
    report({ 1: 10 });
    wait(10_000);
    report({});
    expect(lines()).toEqual(['1 opened manual', '1 closed timeout']);
  });

  it('close of one tap does not count for another', async () => {
    await send('open', 1, 10);
    await send('open', 2);
    report({ 1: 10, 2: 600 });
    await send('close', 2);
    wait(10_000);
    report({ 2: 590 });
    report({});
    expect(lines().slice(2)).toEqual(['1 closed timeout', '2 closed manual']);
  });
});

describe('opens from a schedule', () => {
  const run = { scheduleId: 7, occurrenceDate: '2026-12-10' };
  const openFromSchedule = (durationSec: number) => api.gateway.sendOpen(1, durationSec, run);

  it('are logged with their occurrence, when the device reports them', () => {
    openFromSchedule(600);
    report({});
    expect(lines()).toEqual([]);
    report({ 1: 600 });
    expect(history()).toMatchObject([
      { tapId: 1, type: 'opened', source: 'schedule', ...run, bootId: '00000001' },
    ]);
  });

  it('are logged when they extend a manual run, which then belongs to the schedule', async () => {
    await send('open', 1, 300);
    report({ 1: 300 });
    openFromSchedule(600);
    report({ 1: 299 }); // Sent by the device before it got the open.
    expect(lines()).toEqual(['1 opened manual']);
    report({ 1: 600 });
    report({ 1: 570 });
    wait(570_000);
    report({});
    expect(lines()).toEqual(['1 opened manual', '1 opened schedule', '1 closed timeout']);
    expect(history().at(-1)).toMatchObject(run);
  });

  it('are logged after the manual open, if both were sent before a report', async () => {
    await send('open', 1, 300);
    openFromSchedule(600);
    report({ 1: 300 });
    report({ 1: 600 });
    expect(lines()).toEqual(['1 opened manual', '1 opened schedule']);
  });

  it('are logged once if they were sent twice', () => {
    openFromSchedule(600);
    wait(15_000);
    openFromSchedule(585);
    report({ 1: 600 });
    report({ 1: 585 });
    expect(lines()).toEqual(['1 opened schedule']);
  });

  it('do not label a later manual open', async () => {
    openFromSchedule(60);
    report({ 1: 60 });
    openFromSchedule(90);
    wait(10_000);
    reboot('WATCHDOG'); // So it never got the second open.
    report({});
    await send('open', 1, 120);
    report({ 1: 120 });
    expect(lines()).toEqual(['1 opened schedule', '1 closed boot', '1 opened manual']);
  });

  it('are logged with their occurrence if the device rejects them', () => {
    const commandId = openFromSchedule(600);
    api.transport.receive(TOPICS.eventRejected, { commandId, reason: 'SYSTEM_INACTIVE' });
    expect(history()).toMatchObject([
      { tapId: 1, type: 'rejected', source: 'schedule', ...run, reason: 'SYSTEM_INACTIVE' },
    ]);
  });
});

it('keeps the schedule occurrence of the open on its close', () => {
  const run = { tapId: 1, scheduleId: 7, occurrenceDate: '2026-12-10' };
  new EventRepository(api.db).add({ ...run, type: 'opened', source: 'schedule' }, now);
  report({ 1: 60 });
  wait(60_000);
  report({});
  expect(history()).toMatchObject([
    { ...run, type: 'opened', source: 'schedule' },
    { ...run, type: 'closed', source: 'timeout' },
  ]);
});

describe('after a backend restart, with the end times unknown', () => {
  beforeEach(() => {
    // Only in the database: this backend saw neither of them open.
    const repository = new EventRepository(api.db);
    const opened = { type: 'opened', source: 'manual', bootId: device.bootId } as const;
    repository.add({ ...opened, tapId: 1 }, now);
    repository.add({ ...opened, tapId: 2 }, now);
    wait(60_000);
  });

  it('logs a close it missed and no second open', () => {
    report({ 2: 60 });
    expect(lines()).toEqual(['1 opened manual', '2 opened manual', '1 closed timeout']);
  });

  it.each([
    ['', 0],
    [', also if the clock of the Pi went back', -3_600_000],
  ])('the boot decides%s', (_name, clockChange) => {
    wait(clockChange);
    reboot('BROWNOUT');
    report({});
    expect(history().slice(2)).toMatchObject([
      { tapId: 1, type: 'closed', source: 'boot', reason: 'BROWNOUT' },
      { tapId: 2, type: 'closed', source: 'boot', reason: 'BROWNOUT' },
    ]);
  });
});

it('ignores a tap that is not in the database', () => {
  report({ 2: 60, 9: 60 }, { tapIds: [1, 9, 2] });
  expect(lines()).toEqual(['2 opened manual']);
});

describe('rejected', () => {
  const reject = (commandId: string) => {
    api.transport.receive(TOPICS.eventRejected, { commandId, reason: 'SYSTEM_INACTIVE' });
  };

  it('is logged with the tap and the reason', async () => {
    const first = await send('open', 1);
    await send('open', 2);
    reject(first);
    expect(history()).toMatchObject([
      { tapId: 1, type: 'rejected', source: 'manual', reason: 'SYSTEM_INACTIVE' },
    ]);
  });

  it('is logged once if the message arrives twice', async () => {
    const commandId = await send('open');
    reject(commandId);
    reject(commandId);
    expect(lines()).toEqual(['1 rejected manual']);
  });

  it('is not logged for a command we did not send', () => {
    reject('3f2b8a52-6c1d-4e0f-9a7b-5d4c3b2a1f00');
    expect(lines()).toEqual([]);
  });
});

describe('command id', () => {
  /** The history as short lines with the command id, e.g. "opened manual <id>". */
  const withIds = () =>
    history().map(({ type, source, commandId }) => `${type} ${source} ${commandId ?? 'null'}`);

  it('is the open and the close command of a manual run', async () => {
    const open = await send('open');
    report({ 1: 600 });
    const close = await send('close');
    report({});
    expect(withIds()).toEqual([`opened manual ${open}`, `closed manual ${close}`]);
  });

  it('is the open command of a schedule, also when it extends a manual run', async () => {
    const manual = await send('open', 1, 300);
    report({ 1: 300 });
    const scheduled = api.gateway.sendOpen(1, 600, { scheduleId: 7, occurrenceDate: '2026-12-10' });
    report({ 1: 600 });
    expect(withIds()).toEqual([`opened manual ${manual}`, `opened schedule ${String(scheduled)}`]);
  });

  it('is the rejected command', async () => {
    const commandId = await send('open');
    api.transport.receive(TOPICS.eventRejected, { commandId, reason: 'SYSTEM_INACTIVE' });
    expect(withIds()).toEqual([`rejected manual ${commandId}`]);
  });

  it('is null for an open that no command of ours asked for', () => {
    report({ 1: 60 });
    expect(withIds()).toEqual(['opened manual null']);
  });

  it('is null for a close by timeout', async () => {
    await send('open', 1, 10);
    report({ 1: 10 });
    wait(10_000);
    report({});
    expect(withIds().at(-1)).toBe('closed timeout null');
  });

  it('is null for a close by the system', async () => {
    await send('open');
    report({ 1: 600 });
    await setActive(false);
    report({}, { active: false });
    expect(withIds().at(-1)).toBe('closed system null');
  });

  it('is null for a close by a restart, also with a close command on its way', async () => {
    await send('open');
    report({ 1: 600 });
    await send('close');
    reboot('WATCHDOG');
    report({});
    expect(withIds().at(-1)).toBe('closed boot null');
  });
});
