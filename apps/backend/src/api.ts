import type { App } from './app.js';
import type { Clock } from './clock.js';
import type { Database } from './db/database.js';
import { ScheduleRepository } from './repositories/schedules.js';
import { TapRepository } from './repositories/taps.js';
import { registerScheduleRoutes } from './routes/schedules.js';
import { registerTapRoutes } from './routes/taps.js';
import { ScheduleService } from './services/schedules.js';
import { TapService } from './services/taps.js';

export interface ApiDeps {
  readonly db: Database;
  readonly clock: Clock;
}

/** Connect the layers and add the REST API (DESIGN.md §5) to the app. */
export function registerApi(app: App, { db, clock }: ApiDeps): void {
  const taps = new TapRepository(db);
  const schedules = new ScheduleRepository(db);

  registerTapRoutes(app, new TapService(taps));
  registerScheduleRoutes(app, new ScheduleService(taps, schedules, clock));
}
