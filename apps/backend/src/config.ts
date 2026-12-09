import { z } from 'zod';

/** A plain non-negative integer string ("8080"), the same strictness as path IDs. */
const portSchema = z
  .string()
  .regex(/^\d+$/, 'must be a whole number')
  .transform(Number)
  .pipe(z.number().int().min(1).max(65_535));

export const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'] as const;

/** Environment variables read by the backend. Each later PR adds its own. */
const envSchema = z.object({
  PORT: portSchema.default(8080),
  HOST: z.string().min(1).default('0.0.0.0'),
  LOG_LEVEL: z.enum(LOG_LEVELS).default('info'),
  /** No default: a wrong path would silently start with an empty database. */
  DB_PATH: z.string().min(1),
});

export interface Config {
  readonly port: number;
  readonly host: string;
  readonly logLevel: (typeof LOG_LEVELS)[number];
  readonly dbPath: string;
}

export class ConfigError extends Error {
  override readonly name = 'ConfigError';
}

/**
 * Validate the environment once at startup. Throws a ConfigError that lists
 * every invalid variable, so the process can fail fast with a clear message.
 */
export function loadConfig(env: Readonly<Record<string, string | undefined>>): Config {
  const result = envSchema.safeParse(env);
  if (!result.success) {
    const problems = result.error.issues.map(
      (issue) => `  ${issue.path.join('.') || '(root)'}: ${issue.message}`,
    );
    throw new ConfigError(`Invalid configuration:\n${problems.join('\n')}`);
  }
  const { PORT, HOST, LOG_LEVEL, DB_PATH } = result.data;
  return { port: PORT, host: HOST, logLevel: LOG_LEVEL, dbPath: DB_PATH };
}
