// Backend entry point: load config, build the app, open the DB, connect to MQTT, start the scheduler, listen, shut down cleanly.
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { registerApi } from './api.js';
import { buildApp } from './app.js';
import { systemClock } from './clock.js';
import { ClockJumps } from './clock-jumps.js';
import { ClockSync } from './clock-sync.js';
import { ConfigError, loadConfig } from './config.js';
import { openDatabase } from './db/database.js';
import { DeviceGateway } from './device/gateway.js';
import { DeviceMirror } from './device/mirror.js';
import { SentCommands } from './device/sent-commands.js';
import { MqttTransport } from './device/transport.js';
import { SystemRepository } from './repositories/system.js';

async function main(): Promise<void> {
  const config = loadConfig(process.env);
  const app = buildApp({ logger: { level: config.logLevel } });

  const db = openDatabase(config.dbPath);
  app.log.info({ dbPath: config.dbPath }, 'database ready');

  const { clockSyncFile } = config;
  const clockSync = new ClockSync(
    () => clockSyncFile === undefined || existsSync(clockSyncFile),
    app.log,
  );

  const transport = new MqttTransport(config, app.log);
  const mirror = new DeviceMirror(systemClock);
  const system = new SystemRepository(db);
  const sent = new SentCommands(systemClock);
  const clockJumps = new ClockJumps(systemClock, () => performance.now(), app.log);
  const gateway = new DeviceGateway(
    transport,
    mirror,
    system,
    sent,
    clockJumps,
    randomUUID,
    app.log,
  );

  const { scheduler } = registerApi(app, {
    db,
    clock: systemClock,
    clockSync,
    clockJumps,
    mirror,
    gateway,
  });

  // Runs on app.close(), after in-flight requests have finished.
  app.addHook('onClose', async () => {
    scheduler.stop();
    clockSync.stop();
    clockJumps.stop();
    await transport.stop();
    db.$client.close();
  });
  clockSync.start();
  clockJumps.start();
  // Does not wait for the broker: schedules can be edited without it.
  gateway.start();
  scheduler.start();

  const shutdown = async (signal: NodeJS.Signals): Promise<void> => {
    app.log.info({ signal }, 'shutting down');
    await app.close();
    process.exit(0);
  };
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => {
      void shutdown(signal);
    });
  }

  await app.listen({ host: config.host, port: config.port });
}

main().catch((error: unknown) => {
  // The logger may not exist yet (e.g. invalid config), so write to stderr.
  const message =
    error instanceof ConfigError
      ? error.message
      : `Fatal: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`;
  process.stderr.write(`${message}\n`);
  process.exit(1);
});
