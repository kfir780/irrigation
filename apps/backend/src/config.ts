import { isAbsolute } from 'node:path';
import { z } from 'zod';

/** A plain non-negative integer string ("8080"), the same strictness as path IDs. */
const portSchema = z
  .string()
  .regex(/^\d+$/, 'must be a whole number')
  .transform(Number)
  .pipe(z.number().int().min(1).max(65_535));

/** The CLOCK_SYNC_FILE that turns the check off. */
const NO_CLOCK_CHECK = 'none';

export const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'] as const;

/** Environment variables read by the backend. Each later PR adds its own. */
const envSchema = z.object({
  PORT: portSchema.default(8080),
  HOST: z.string().min(1).default('0.0.0.0'),
  LOG_LEVEL: z.enum(LOG_LEVELS).default('info'),
  /** No default: a wrong path would silently start with an empty database. */
  DB_PATH: z.string().min(1),
  MQTT_URL: z.url({ protocol: /^mqtts?$/, error: 'must be an mqtt:// or mqtts:// URL' }),
  MQTT_USERNAME: z.string().min(1),
  MQTT_PASSWORD: z.string().min(1),
  /** No default: without the check, a wrong clock would water at the wrong time. */
  CLOCK_SYNC_FILE: z.string().refine((value) => value === NO_CLOCK_CHECK || isAbsolute(value), {
    error: `must be an absolute path, or "${NO_CLOCK_CHECK}" to trust the clock`,
  }),
  /** Optional: the built web app. Unset in development, where Vite serves it. */
  WEB_DIST_DIR: z.string().refine(isAbsolute, { error: 'must be an absolute path' }).optional(),
});

/** Environment variables read by the backup command (`dist/backup.js`). */
const backupEnvSchema = z.object({
  DB_PATH: z.string().min(1),
  BACKUP_DIR: z.string().refine(isAbsolute, { error: 'must be an absolute path' }),
});

export interface Config {
  readonly port: number;
  readonly host: string;
  readonly logLevel: (typeof LOG_LEVELS)[number];
  readonly dbPath: string;
  readonly mqttUrl: string;
  readonly mqttUsername: string;
  readonly mqttPassword: string;
  /** Exists once the clock is synced. Undefined: always trust the clock. */
  readonly clockSyncFile: string | undefined;
  /** The built web app to serve. Undefined: serve no web app. */
  readonly webDistDir: string | undefined;
}

export class ConfigError extends Error {
  override readonly name = 'ConfigError';
}

export interface BackupConfig {
  readonly dbPath: string;
  readonly backupDir: string;
}

function parseEnv<T>(schema: z.ZodType<T>, env: Readonly<Record<string, string | undefined>>): T {
  const result = schema.safeParse(env);
  if (!result.success) {
    const problems = result.error.issues.map(
      (issue) => `  ${issue.path.join('.') || '(root)'}: ${issue.message}`,
    );
    throw new ConfigError(`Invalid configuration:\n${problems.join('\n')}`);
  }
  return result.data;
}

/**
 * Validate the environment once at startup. Throws a ConfigError that lists
 * every invalid variable, so the process can fail fast with a clear message.
 */
export function loadConfig(env: Readonly<Record<string, string | undefined>>): Config {
  const data = parseEnv(envSchema, env);
  return {
    port: data.PORT,
    host: data.HOST,
    logLevel: data.LOG_LEVEL,
    dbPath: data.DB_PATH,
    mqttUrl: data.MQTT_URL,
    mqttUsername: data.MQTT_USERNAME,
    mqttPassword: data.MQTT_PASSWORD,
    clockSyncFile: data.CLOCK_SYNC_FILE === NO_CLOCK_CHECK ? undefined : data.CLOCK_SYNC_FILE,
    webDistDir: data.WEB_DIST_DIR,
  };
}

/** For the backup command: the same DB_PATH as the backend, and where to write. */
export function loadBackupConfig(env: Readonly<Record<string, string | undefined>>): BackupConfig {
  const data = parseEnv(backupEnvSchema, env);
  return { dbPath: data.DB_PATH, backupDir: data.BACKUP_DIR };
}
