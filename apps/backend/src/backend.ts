import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { registerApi } from './api.js';
import { buildApp, type App } from './app.js';
import type { Clock } from './clock.js';
import { ClockJumps } from './clock-jumps.js';
import { ClockSync } from './clock-sync.js';
import type { Config } from './config.js';
import { openDatabase } from './db/database.js';
import { DeviceGateway } from './device/gateway.js';
import { DeviceLiveness } from './device/liveness.js';
import { DeviceMirror } from './device/mirror.js';
import { SentCommands } from './device/sent-commands.js';
import { MqttTransport } from './device/transport.js';
import { SystemRepository } from './repositories/system.js';
import type { Scheduler } from './scheduler/scheduler.js';
import { registerWebApp } from './web-app.js';

/**
 * The whole backend, wired as in production: the app, the DB, MQTT and the scheduler.
 * The entry point and the integration tests both use it. Stop it with `app.close()`.
 */
export class Backend {
  readonly app: App;
  private readonly clockSync: ClockSync;
  private readonly clockJumps: ClockJumps;
  private readonly gateway: DeviceGateway;
  private readonly scheduler: Scheduler;

  /** Opens the DB, but connects to nothing until start(). */
  constructor(config: Config, clock: Clock) {
    this.app = buildApp({ logger: { level: config.logLevel } });

    const db = openDatabase(config.dbPath);
    this.app.log.info({ dbPath: config.dbPath }, 'database ready');

    const { clockSyncFile } = config;
    this.clockSync = new ClockSync(
      () => clockSyncFile === undefined || existsSync(clockSyncFile),
      this.app.log,
      `the file ${String(clockSyncFile)}, which the time service creates once the clock is synced`,
    );

    const transport = new MqttTransport(config, this.app.log);
    const mirror = new DeviceMirror(clock);
    const system = new SystemRepository(db);
    const sent = new SentCommands(clock);
    this.clockJumps = new ClockJumps(clock, () => performance.now(), this.app.log);
    this.gateway = new DeviceGateway(
      transport,
      mirror,
      system,
      sent,
      this.clockJumps,
      new DeviceLiveness(),
      randomUUID,
      this.app.log,
    );

    const { scheduler, connectionLog } = registerApi(this.app, {
      db,
      clock,
      clockSync: this.clockSync,
      clockJumps: this.clockJumps,
      mirror,
      gateway: this.gateway,
    });
    this.scheduler = scheduler;
    if (config.webDistDir !== undefined) {
      registerWebApp(this.app, config.webDistDir);
    }

    // Runs on app.close(), after in-flight requests have finished.
    this.app.addHook('onClose', async () => {
      this.scheduler.stop();
      this.gateway.stop();
      this.clockSync.stop();
      this.clockJumps.stop();
      await transport.stop();
      connectionLog.stop(); // No message can start its timers again now.
      db.$client.close();
    });
  }

  /** Starts the clock checks, the broker connection and the scheduler. Does not listen. */
  start(): void {
    this.clockSync.start();
    this.clockJumps.start();
    // Does not wait for the broker: schedules can be edited without it.
    this.gateway.start();
    this.scheduler.start();
  }
}
