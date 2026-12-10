import { commandAcceptedSchema, TOPICS, type ResetReason } from '@irrigation/contract';
import { asc } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { events } from './db/schema.js';
import { ANSWER_TIMEOUT_MS } from './device/sent-commands.js';
import { EventRepository } from './repositories/events.js';
import { ONLINE } from './testing/fake-transport.js';
import { buildTestApi } from './testing/test-api.js';

const NOW = new Date('2026-12-10T04:00:00.000Z');

let now: Date;
let api: ReturnType<typeof buildTestApi>;
beforeEach(() => {
  now = NOW;
  api = buildTestApi({ now: () => now });
  api.system.setActive(true);
  api.transport.receive(TOPICS.status, ONLINE);
  report({});
});
afterEach(async () => {
  await api.app.close();
});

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
  api.transport.receive(TOPICS.state, { active, taps }, retained);
}

/** The device connects and reports, like the ESP32: status first, then state. */
function connectDevice(
  uptimeSec: number,
  resetReason: ResetReason,
  ...[left = {}, options = {}]: Partial<Parameters<typeof report>>
): void {
  api.transport.receive(TOPICS.status, { online: true, resetReason, uptimeSec });
  report(left, options);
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
    api.transport.receive(TOPICS.status, ONLINE, true);
    report({}, { retained: true });
    expect(lines()).toEqual(['1 opened manual']);
    connectDevice(3600 + 700, 'POWER_ON');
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

describe('closed by a reboot', () => {
  beforeEach(async () => {
    await send('open');
    report({ 1: 600 });
    wait(60_000);
  });
  const last = () => history().at(-1);

  it.each(['POWER_ON', 'WATCHDOG', 'BROWNOUT', 'SOFTWARE', 'OTHER'] as const)(
    'is boot, with reason %s',
    (resetReason) => {
      api.transport.receive(TOPICS.status, { online: false });
      connectDevice(3, resetReason);
      expect(last()).toMatchObject({
        tapId: 1,
        type: 'closed',
        source: 'boot',
        reason: resetReason,
      });
    },
  );

  it('is logged for every open tap', async () => {
    await send('open', 2);
    report({ 1: 540, 2: 600 });
    wait(10_000);
    connectDevice(3, 'POWER_ON');
    expect(lines().slice(2)).toEqual(['1 closed boot', '2 closed boot']);
  });

  it('is boot also if it took the device minutes to connect again', () => {
    wait(300_000);
    connectDevice(299, 'POWER_ON');
    expect(last()?.source).toBe('boot');
  });

  it('is boot when the device lost its saved mode and reports inactive', () => {
    connectDevice(3, 'POWER_ON', {}, { active: false });
    expect(last()?.source).toBe('boot');
  });

  it('is boot when a close command was on its way', async () => {
    await send('close');
    wait(10_000);
    connectDevice(3, 'WATCHDOG');
    expect(last()?.source).toBe('boot');
  });

  it('is timeout if the tap had already reached its end before the reboot', () => {
    wait(3_600_000);
    connectDevice(3, 'POWER_ON');
    expect(last()).toMatchObject({ source: 'timeout', reason: null });
  });

  it('is not boot when the device only lost its connection', () => {
    api.transport.receive(TOPICS.status, { online: false });
    wait(540_000);
    connectDevice(3600 + 600, 'WATCHDOG');
    expect(last()).toMatchObject({ source: 'timeout', reason: null });
  });

  it('waits for the status if a state arrives first', () => {
    api.transport.receive(TOPICS.status, { online: false });
    report({});
    expect(lines()).toEqual(['1 opened manual']);
    connectDevice(3, 'WATCHDOG');
    expect(last()?.source).toBe('boot');
  });

  it('does not count for a run that started after it', async () => {
    connectDevice(3, 'WATCHDOG');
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
    repository.add({ tapId: 1, type: 'opened', source: 'manual' }, now);
    repository.add({ tapId: 2, type: 'opened', source: 'manual' }, now);
    api.transport.handlers?.disconnected();
    wait(60_000);
  });

  it('logs a close it missed and no second open', () => {
    connectDevice(3600 + 60, 'POWER_ON', { 2: 60 });
    expect(lines()).toEqual(['1 opened manual', '2 opened manual', '1 closed timeout']);
  });

  it('the boot decides', () => {
    connectDevice(30, 'BROWNOUT');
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
