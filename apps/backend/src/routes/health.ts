import { HEALTH_URL, healthSchema } from '@irrigation/contract';
import type { App } from '../app.js';
import type { HealthService } from '../services/health.js';

export function registerHealthRoutes(app: App, health: HealthService): void {
  app.get(HEALTH_URL, { schema: { response: { 200: healthSchema } } }, () => health.check());
}
