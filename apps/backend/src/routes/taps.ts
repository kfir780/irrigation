import {
  TAP_URL,
  TAPS_URL,
  tapListSchema,
  tapParamsSchema,
  tapPatchSchema,
  tapSchema,
} from '@irrigation/contract';
import type { App } from '../app.js';
import type { TapService } from '../services/taps.js';

export function registerTapRoutes(app: App, taps: TapService): void {
  app.get(TAPS_URL, { schema: { response: { 200: tapListSchema } } }, () => taps.list());

  app.patch(
    TAP_URL,
    { schema: { params: tapParamsSchema, body: tapPatchSchema, response: { 200: tapSchema } } },
    (request) => taps.rename(request.params.id, request.body.name),
  );
}
