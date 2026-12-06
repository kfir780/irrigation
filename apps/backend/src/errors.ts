import { ERROR_CODES, type ErrorCode, type ErrorResponse } from '@irrigation/contract';
import {
  hasZodFastifySchemaValidationErrors,
  isResponseSerializationError,
} from 'fastify-type-provider-zod';

/**
 * An expected error with a known code and status. Services throw it; the app's
 * error handler turns it into the common error response.
 */
export class AppError extends Error {
  override readonly name = 'AppError';

  constructor(
    readonly statusCode: number,
    readonly code: ErrorCode,
    message: string,
    readonly details?: Readonly<Record<string, unknown>>,
  ) {
    super(message);
  }
}

export interface MappedError {
  readonly statusCode: number;
  readonly body: ErrorResponse;
}

function statusCodeOf(error: unknown): number | undefined {
  if (typeof error === 'object' && error !== null && 'statusCode' in error) {
    const { statusCode } = error;
    if (typeof statusCode === 'number') return statusCode;
  }
  return undefined;
}

/**
 * Map any thrown value to the one error response shape:
 * - AppError: its own status, code, message and details
 * - request validation (zod): 400 VALIDATION_ERROR with the issues
 * - other Fastify client errors (bad JSON, wrong content type, body too large):
 *   their 4xx status, VALIDATION_ERROR
 * - anything else, including response serialization errors: 500 INTERNAL_ERROR,
 *   with a generic message (the details go to the log, not to the client)
 */
export function toErrorResponse(error: unknown): MappedError {
  if (error instanceof AppError) {
    return {
      statusCode: error.statusCode,
      body: {
        error: error.code,
        message: error.message,
        ...(error.details === undefined ? {} : { details: { ...error.details } }),
      },
    };
  }

  if (hasZodFastifySchemaValidationErrors(error)) {
    return {
      statusCode: 400,
      body: {
        error: ERROR_CODES.VALIDATION_ERROR,
        message: `Invalid request ${error.validationContext ?? 'input'}`,
        details: {
          issues: error.validation.map((issue) => ({
            path: issue.instancePath,
            message: issue.message ?? 'invalid',
          })),
        },
      },
    };
  }

  const statusCode = statusCodeOf(error);
  if (
    !isResponseSerializationError(error) &&
    error instanceof Error &&
    statusCode !== undefined &&
    statusCode >= 400 &&
    statusCode < 500
  ) {
    return {
      statusCode,
      body: { error: ERROR_CODES.VALIDATION_ERROR, message: error.message },
    };
  }

  return {
    statusCode: 500,
    body: { error: ERROR_CODES.INTERNAL_ERROR, message: 'Internal server error' },
  };
}
