import type { App } from './app.js';
import type { Clock } from './clock.js';
import type { Database } from './db/database.js';
import { createScheduleRepository } from './repositories/schedules.js';
import { createTapRepository } from './repositories/taps.js';
import { registerScheduleRoutes } from './routes/schedules.js';
import { registerTapRoutes } from './routes/taps.js';
import { createScheduleService } from './services/schedules.js';
import { createTapService } from './services/taps.js';

export interface ApiDeps {
  readonly db: Database;
  readonly clock: Clock;
}

/** Connect the layers and add the REST API (DESIGN.md §5) to the app. */
export function registerApi(app: App, { db, clock }: ApiDeps): void {
  const taps = createTapRepository(db);
  const schedules = createScheduleRepository(db);

  registerTapRoutes(app, createTapService({ taps }));
  registerScheduleRoutes(app, createScheduleService({ taps, schedules, clock }));
}
