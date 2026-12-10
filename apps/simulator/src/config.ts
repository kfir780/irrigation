import { resetReasonSchema, type ResetReason } from '@irrigation/contract';
import { z } from 'zod';

const envSchema = z.object({
  MQTT_URL: z.url({ protocol: /^mqtts?$/, error: 'must be an mqtt:// or mqtts:// URL' }),
  MQTT_USERNAME: z.string().min(1),
  MQTT_PASSWORD: z.string().min(1),
  SIMULATOR_RESET_REASON: resetReasonSchema.default('POWER_ON'),
});

export interface Config {
  readonly mqttUrl: string;
  readonly mqttUsername: string;
  readonly mqttPassword: string;
  /** The reset reason to report, as if the ESP32 just booted because of it. */
  readonly resetReason: ResetReason;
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
  const { data } = result;
  return {
    mqttUrl: data.MQTT_URL,
    mqttUsername: data.MQTT_USERNAME,
    mqttPassword: data.MQTT_PASSWORD,
    resetReason: data.SIMULATOR_RESET_REASON,
  };
}
