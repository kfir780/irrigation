import { randomUUID } from 'node:crypto';
import { registerApi } from '../api.js';
import { buildApp } from '../app.js';
import type { Clock } from '../clock.js';
import { ClockJumps } from '../clock-jumps.js';
import { ClockSync } from '../clock-sync.js';
import { IN_MEMORY, openDatabase } from '../db/database.js';
import { DeviceGateway } from '../device/gateway.js';
import { DeviceLiveness } from '../device/liveness.js';
import { DeviceMirror } from '../device/mirror.js';
import { SentCommands } from '../device/sent-commands.js';
import { SystemRepository } from '../repositories/system.js';
import { FakeTransport } from './fake-transport.js';

interface TestApiOptions {
  readonly isClockSynced?: () => boolean;
  /** By default it moves together with the clock, so the clock never jumps. */
  readonly monotonicMs?: () => number;
}

/**
 * The whole API with an in-memory database and a fake broker connection. The scheduler's
 * timer is not started: call scheduler.tick().
 */
export function buildTestApi(
  clock: Clock,
  { isClockSynced = () => true, monotonicMs = () => clock.now().getTime() }: TestApiOptions = {},
) {
  const app = buildApp({ logger: false });
  const db = openDatabase(IN_MEMORY);
  const transport = new FakeTransport();
  const mirror = new DeviceMirror(clock);
  const system = new SystemRepository(db);
  const sent = new SentCommands(clock);
  const clockJumps = new ClockJumps(clock, monotonicMs, app.log);
  const gateway = new DeviceGateway(
    transport,
    mirror,
    system,
    sent,
    clockJumps,
    new DeviceLiveness(),
    randomUUID,
    app.log,
  );
  const clockSync = new ClockSync(isClockSynced, app.log);
  app.addHook('onClose', () => {
    gateway.stop();
    clockSync.stop();
    connectionLog.stop();
    db.$client.close();
  });
  const { scheduler, connectionLog } = registerApi(app, {
    db,
    clock,
    clockSync,
    clockJumps,
    mirror,
    gateway,
  });
  clockSync.start();
  gateway.start();
  return { app, db, transport, system, mirror, gateway, scheduler };
}
