import { z } from 'zod';

const envSchema = z.object({
  MQTT_URL: z.url({ protocol: /^mqtts?$/, error: 'must be an mqtt:// or mqtts:// URL' }),
  MQTT_USERNAME: z.string().min(1),
  MQTT_PASSWORD: z.string().min(1),
});

export interface Config {
  readonly mqttUrl: string;
  readonly mqttUsername: string;
  readonly mqttPassword: string;
}

export class ConfigError extends Error {
  override readonly name = 'ConfigError';
}

/** Validate the environment at startup. The error lists every invalid variable. */
export function loadConfig(env: Readonly<Record<string, string | undefined>>): Config {
  const result = envSchema.safeParse(env);
  if (!result.success) {
    const problems = result.error.issues.map(
      (issue) => `  ${issue.path.join('.')}: ${issue.message}`,
    );
    throw new ConfigError(`Invalid configuration:\n${problems.join('\n')}`);
  }
  const { MQTT_URL, MQTT_USERNAME, MQTT_PASSWORD } = result.data;
  return { mqttUrl: MQTT_URL, mqttUsername: MQTT_USERNAME, mqttPassword: MQTT_PASSWORD };
}
