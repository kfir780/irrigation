import {
  scheduleInputSchema,
  scheduleListSchema,
  scheduleParamsSchema,
  schedulePatchSchema,
  scheduleSchema,
  tapParamsSchema,
} from '@irrigation/contract';
import type { App } from '../app.js';
import type { ScheduleService } from '../services/schedules.js';

export function registerScheduleRoutes(app: App, schedules: ScheduleService): void {
  app.get('/schedules', { schema: { response: { 200: scheduleListSchema } } }, () =>
    schedules.list(),
  );

  app.post(
    '/taps/:id/schedules',
    {
      schema: {
        params: tapParamsSchema,
        body: scheduleInputSchema,
        response: { 201: scheduleSchema },
      },
    },
    (request, reply) => {
      reply.status(201);
      return schedules.create(request.params.id, request.body);
    },
  );

  app.put(
    '/taps/:id/schedules/:sid',
    {
      schema: {
        params: scheduleParamsSchema,
        body: scheduleInputSchema,
        response: { 200: scheduleSchema },
      },
    },
    (request) => schedules.replace(request.params.id, request.params.sid, request.body),
  );

  app.patch(
    '/taps/:id/schedules/:sid',
    {
      schema: {
        params: scheduleParamsSchema,
        body: schedulePatchSchema,
        response: { 200: scheduleSchema },
      },
    },
    (request) => schedules.setEnabled(request.params.id, request.params.sid, request.body.enabled),
  );

  app.delete(
    '/taps/:id/schedules/:sid',
    { schema: { params: scheduleParamsSchema } },
    (request, reply) => {
      schedules.delete(request.params.id, request.params.sid);
      return reply.status(204).send();
    },
  );
}
