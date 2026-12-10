import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from './config.js';

const env = { MQTT_URL: 'mqtt://localhost:1883', MQTT_USERNAME: 'user', MQTT_PASSWORD: 'test' };

describe('loadConfig', () => {
  it('reads the broker settings', () => {
    expect(loadConfig(env)).toEqual({
      mqttUrl: 'mqtt://localhost:1883',
      mqttUsername: 'user',
      mqttPassword: 'test',
      resetReason: 'POWER_ON',
    });
  });

  it('reads the reset reason to simulate', () => {
    expect(loadConfig({ ...env, SIMULATOR_RESET_REASON: 'WATCHDOG' }).resetReason).toBe('WATCHDOG');
    expect(() => loadConfig({ ...env, SIMULATOR_RESET_REASON: 'X' })).toThrow(
      /SIMULATOR_RESET_REASON/,
    );
  });

  it.each(['localhost:1883', 'http://localhost:1883', ''])('rejects MQTT_URL %j', (MQTT_URL) => {
    expect(() => loadConfig({ ...env, MQTT_URL })).toThrow(ConfigError);
  });

  it('requires a username and password, and lists every problem', () => {
    expect(() => loadConfig({})).toThrow(/MQTT_URL[^]*MQTT_USERNAME[^]*MQTT_PASSWORD/);
    expect(() => loadConfig({ ...env, MQTT_PASSWORD: '' })).toThrow(/MQTT_PASSWORD/);
  });
});
