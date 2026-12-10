import { tapListSchema, tapParamsSchema, tapPatchSchema, tapSchema } from '@irrigation/contract';
import type { App } from '../app.js';
import type { TapService } from '../services/taps.js';

export function registerTapRoutes(app: App, taps: TapService): void {
  app.get('/taps', { schema: { response: { 200: tapListSchema } } }, () => taps.list());

  app.patch(
    '/taps/:id',
    { schema: { params: tapParamsSchema, body: tapPatchSchema, response: { 200: tapSchema } } },
    (request) => taps.rename(request.params.id, request.body.name),
  );
}
