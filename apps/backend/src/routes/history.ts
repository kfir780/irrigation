import { HISTORY_URL, historyQuerySchema, historySchema } from '@irrigation/contract';
import type { App } from '../app.js';
import type { HistoryService } from '../services/history.js';

export function registerHistoryRoutes(app: App, history: HistoryService): void {
  app.get(
    HISTORY_URL,
    { schema: { querystring: historyQuerySchema, response: { 200: historySchema } } },
    (request) => history.list(request.query.before),
  );
}
