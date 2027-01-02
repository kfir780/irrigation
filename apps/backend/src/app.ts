import { ERROR_CODES, type ErrorResponse } from '@irrigation/contract';
import Fastify, { type FastifyServerOptions } from 'fastify';
import {
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from 'fastify-type-provider-zod';
import { toErrorResponse } from './errors.js';

export interface AppOptions {
  /** pino options, or false to disable logging (tests). */
  readonly logger: NonNullable<FastifyServerOptions['logger']>;
}

/**
 * Build the Fastify app without listening, so tests can use inject().
 * Routes validate with the zod schemas from @irrigation/contract, and every
 * error leaves as { error, message, details? }.
 */
export function buildApp(options: AppOptions) {
  const app = Fastify({ logger: options.logger }).withTypeProvider<ZodTypeProvider>();

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  // No browser may keep an answer and show it later as if it were current (DESIGN.md §5). Only the
  // web app's files set a header of their own.
  app.addHook('onSend', (_request, reply, _payload, done) => {
    if (!reply.hasHeader('cache-control')) reply.header('cache-control', 'no-store');
    done();
  });

  app.setErrorHandler((error, request, reply) => {
    const { statusCode, body } = toErrorResponse(error);
    if (statusCode >= 500) {
      request.log.error({ err: error }, 'request failed');
    }
    return reply.status(statusCode).send(body);
  });

  app.setNotFoundHandler((request, reply) => {
    const body: ErrorResponse = {
      error: ERROR_CODES.NOT_FOUND,
      message: `Route ${request.method} ${request.url} not found`,
    };
    return reply.status(404).send(body);
  });

  return app;
}

export type App = ReturnType<typeof buildApp>;
