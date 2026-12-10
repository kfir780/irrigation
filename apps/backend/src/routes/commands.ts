import {
  commandAcceptedSchema,
  openTapBodySchema,
  systemBodySchema,
  tapParamsSchema,
} from '@irrigation/contract';
import type { App } from '../app.js';
import type { CommandService } from '../services/commands.js';
import { SYSTEM_URL, TAPS_URL } from './paths.js';

/** Every command answers 202: accepted and sent, but not confirmed by the device yet. */
const response = { 202: commandAcceptedSchema };

export function registerCommandRoutes(app: App, commands: CommandService): void {
  app.post(
    `${TAPS_URL}/:id/open`,
    { schema: { params: tapParamsSchema, body: openTapBodySchema, response } },
    (request, reply) => {
      reply.status(202);
      return { commandId: commands.open(request.params.id, request.body.durationSec) };
    },
  );

  app.post(
    `${TAPS_URL}/:id/close`,
    { schema: { params: tapParamsSchema, response } },
    (request, reply) => {
      reply.status(202);
      return { commandId: commands.close(request.params.id) };
    },
  );

  app.put(SYSTEM_URL, { schema: { body: systemBodySchema, response } }, (request, reply) => {
    reply.status(202);
    return { commandId: commands.setActive(request.body.active) };
  });
}
