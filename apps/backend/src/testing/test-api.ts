import { randomUUID } from 'node:crypto';
import { registerApi } from '../api.js';
import { buildApp } from '../app.js';
import type { Clock } from '../clock.js';
import { IN_MEMORY, openDatabase } from '../db/database.js';
import { DeviceGateway } from '../device/gateway.js';
import { DeviceMirror } from '../device/mirror.js';
import { SentCommands } from '../device/sent-commands.js';
import { SystemRepository } from '../repositories/system.js';
import { FakeTransport } from './fake-transport.js';

/** The whole API with an in-memory database and a fake broker connection. */
export function buildTestApi(clock: Clock) {
  const app = buildApp({ logger: false });
  const db = openDatabase(IN_MEMORY);
  const transport = new FakeTransport();
  const mirror = new DeviceMirror(clock);
  const system = new SystemRepository(db);
  const sent = new SentCommands(clock);
  const gateway = new DeviceGateway(transport, mirror, system, sent, randomUUID, app.log);
  app.addHook('onClose', () => {
    db.$client.close();
  });
  registerApi(app, { db, clock, mirror, gateway });
  gateway.start();
  return { app, db, transport, system, mirror, gateway };
}
