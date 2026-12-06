import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from './config.js';

describe('loadConfig', () => {
  it('uses defaults when nothing is set', () => {
    expect(loadConfig({})).toEqual({ port: 8080, host: '0.0.0.0', logLevel: 'info' });
  });

  it('reads PORT, HOST and LOG_LEVEL', () => {
    expect(loadConfig({ PORT: '3000', HOST: '127.0.0.1', LOG_LEVEL: 'debug' })).toEqual({
      port: 3000,
      host: '127.0.0.1',
      logLevel: 'debug',
    });
  });

  it('ignores unrelated environment variables', () => {
    expect(loadConfig({ PATH: '/usr/bin', HOME: '/root' }).port).toBe(8080);
  });

  it.each(['0', '65536', '80.5', '1e3', ' 80', 'abc', ''])('rejects PORT %j', (PORT) => {
    expect(() => loadConfig({ PORT })).toThrow(ConfigError);
  });

  it('accepts the PORT boundaries', () => {
    expect(loadConfig({ PORT: '1' }).port).toBe(1);
    expect(loadConfig({ PORT: '65535' }).port).toBe(65_535);
  });

  it('rejects an unknown LOG_LEVEL and an empty HOST', () => {
    expect(() => loadConfig({ LOG_LEVEL: 'verbose' })).toThrow(ConfigError);
    expect(() => loadConfig({ HOST: '' })).toThrow(ConfigError);
  });

  it('lists every invalid variable in one clear message', () => {
    let caught: unknown;
    try {
      loadConfig({ PORT: 'abc', LOG_LEVEL: 'verbose' });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(ConfigError);
    const message = (caught as ConfigError).message;
    expect(message).toMatch(/^Invalid configuration:/);
    expect(message).toContain('PORT');
    expect(message).toContain('LOG_LEVEL');
  });
});
