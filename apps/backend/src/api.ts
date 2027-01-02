import type { App } from './app.js';
import type { Clock } from './clock.js';
import type { ClockJumps } from './clock-jumps.js';
import type { ClockSync } from './clock-sync.js';
import type { Database } from './db/database.js';
import type { DeviceGateway } from './device/gateway.js';
import type { DeviceMirror } from './device/mirror.js';
import { EventRepository } from './repositories/events.js';
import { ScheduleRepository } from './repositories/schedules.js';
import { SystemRepository } from './repositories/system.js';
import { TapRepository } from './repositories/taps.js';
import { registerCommandRoutes } from './routes/commands.js';
import { registerHealthRoutes } from './routes/health.js';
import { registerHistoryRoutes } from './routes/history.js';
import { registerLiveRoutes } from './routes/live.js';
import { registerScheduleRoutes } from './routes/schedules.js';
import { registerTapRoutes } from './routes/taps.js';
import { Scheduler } from './scheduler/scheduler.js';
import { CommandService } from './services/commands.js';
import { ConnectionLog } from './services/connection-log.js';
import { EventLog } from './services/event-log.js';
import { HealthService } from './services/health.js';
import { HistoryService } from './services/history.js';
import { LiveUpdates } from './services/live.js';
import { ScheduleService } from './services/schedules.js';
import { TapOpener } from './services/tap-opener.js';
import { TapService } from './services/taps.js';

export interface ApiDeps {
  readonly db: Database;
  readonly clock: Clock;
  readonly clockSync: ClockSync;
  readonly clockJumps: ClockJumps;
  readonly mirror: DeviceMirror;
  readonly gateway: DeviceGateway;
}

/**
 * Connect the layers and add the REST API (DESIGN.md §5) to the app. Returns the scheduler,
 * which the caller starts and stops, and the connection log, which the caller stops.
 */
export function registerApi(
  app: App,
  { db, clock, clockSync, clockJumps, mirror, gateway }: ApiDeps,
): { readonly scheduler: Scheduler; readonly connectionLog: ConnectionLog } {
  const taps = new TapRepository(db);
  const schedules = new ScheduleRepository(db);
  const system = new SystemRepository(db);
  const events = new EventRepository(db);

  const opener = new TapOpener(events, mirror, gateway, clockJumps);
  const live = new LiveUpdates(taps, system, events, mirror, clockSync, clockJumps);
  events.onAdded(() => {
    live.historyChanged();
  });
  const connectionLog = new ConnectionLog(events, mirror, clockSync, clock, app.log);
  gateway.addListener(connectionLog);
  gateway.addListener(new EventLog(taps, events, mirror, gateway.sent, clock));
  gateway.addListener(live);

  const scheduler = new Scheduler(
    schedules,
    system,
    events,
    mirror,
    gateway,
    opener,
    clockSync,
    clockJumps,
    app.log,
  );
  gateway.addListener(scheduler); // After the event log, which saves the opens it waits for.

  clockSync.onSynced(() => {
    connectionLog.clockSynced();
  });
  clockSync.onSynced(() => {
    live.stateChanged();
  });
  clockSync.onSynced(() => {
    scheduler.tick();
  });

  registerTapRoutes(app, new TapService(taps, live));
  registerScheduleRoutes(app, new ScheduleService(taps, schedules, events, clock, clockSync));
  registerCommandRoutes(app, new CommandService(taps, system, mirror, gateway, opener));
  registerLiveRoutes(app, live);
  registerHistoryRoutes(app, new HistoryService(taps, events, clock));
  registerHealthRoutes(app, new HealthService(gateway, clockSync));
  return { scheduler, connectionLog };
}
